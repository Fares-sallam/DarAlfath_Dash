import { describe, expect, it } from 'vitest';
import { DEFAULT_APP_CONTROL, resolveAppControl, type AppControl } from './appControl';
import { appControlProblems, huaweiFeaturesTurnedOn, maintenanceOff, minimumReleaseProblems, raisesMinimum, withCampaign } from './appControlDraft';

const draft = (over: Partial<{ maintenance: object; update: object; popup: object }> = {}): AppControl => ({
  mirrorWeb: DEFAULT_APP_CONTROL.mirrorWeb,
  maintenance: { ...DEFAULT_APP_CONTROL.maintenance, ...(over.maintenance ?? {}) },
  update: { ...DEFAULT_APP_CONTROL.update, ...(over.update ?? {}) },
  popup: { ...DEFAULT_APP_CONTROL.popup, ...(over.popup ?? {}) },
});

describe('appControlProblems', () => {
  it('nothing switched on has none', () => {
    expect(appControlProblems(DEFAULT_APP_CONTROL)).toEqual([]);
  });

  it('windows must end after they start', () => {
    expect(appControlProblems(draft({ maintenance: { startsAt: '2026-11-22T12:00:00Z', endsAt: '2026-11-22T10:00:00Z' } }))[0]).toContain('الصيانة');
    expect(appControlProblems(draft({ popup: { startsAt: '2026-11-22T12:00:00Z', endsAt: '2026-11-22T12:00:00Z' } }))[0]).toContain('النافذة');
    expect(appControlProblems(draft({ maintenance: { startsAt: '2026-11-22T10:00:00Z', endsAt: '2026-11-22T12:00:00Z' } }))).toEqual([]);
  });

  it('a switched-on pop-up needs something to say, and its addresses must be safe', () => {
    expect(appControlProblems(draft({ popup: { enabled: true } }))[0]).toContain('اكتب عنوان');
    expect(appControlProblems(draft({ popup: { enabled: true, title: 'عرض' } }))).toEqual([]);
    expect(appControlProblems(draft({ popup: { title: 'عرض', linkUrl: 'javascript:alert(1)' } }))[0]).toContain('الرابط');
    expect(appControlProblems(draft({ popup: { title: 'عرض', linkUrl: '/book/1' } }))).toEqual([]);
    expect(appControlProblems(draft({ popup: { title: 'عرض', imageUrl: 'http://x.com/a.png' } }))[0]).toContain('https');
  });

  it('store addresses and build numbers', () => {
    const none = { ios: null, android: null, huawei: null };
    expect(appControlProblems(draft({ update: { storeUrl: { ios: 'http://x', android: '', huawei: '' } } }))[0]).toContain('iOS');
    expect(appControlProblems(draft({ update: { minBuild: { ...none, ios: 12 }, recommendedBuild: { ...none, ios: 10 } } }))[0]).toContain('مقترح');
    expect(appControlProblems(draft({ update: { minBuild: { ...none, ios: 12 }, recommendedBuild: { ...none, ios: 14 } } }))).toEqual([]);
  });
});

describe('withCampaign', () => {
  it('gives a switched-on pop-up with no campaign one, and leaves the rest alone', () => {
    const on = withCampaign({ ...DEFAULT_APP_CONTROL.popup, enabled: true, title: 'x' }, 1_700_000_000_000, () => 0.5);
    expect(on.campaign).toMatch(/^c[a-z0-9]+$/);
    expect(resolveAppControl({ popup: on }).popup.campaign).toBe(on.campaign);
    expect(withCampaign({ ...DEFAULT_APP_CONTROL.popup, enabled: false })).toEqual(DEFAULT_APP_CONTROL.popup);
    expect(withCampaign({ ...DEFAULT_APP_CONTROL.popup, enabled: true, campaign: 'keepme1' }).campaign).toBe('keepme1');
  });
});

describe('raisesMinimum', () => {
  it('names the platforms where the minimum goes up or appears', () => {
    const saved = draft({ update: { minBuild: { ios: 10, android: null } } });
    expect(raisesMinimum(saved, saved)).toEqual([]);
    expect(raisesMinimum(saved, draft({ update: { minBuild: { ios: 12, android: null } } }))).toEqual([{ platform: 'ios', label: 'iOS', build: 12 }]);
    expect(raisesMinimum(saved, draft({ update: { minBuild: { ios: 10, android: 17 } } }))).toEqual([{ platform: 'android', label: 'أندرويد', build: 17 }]);
    expect(raisesMinimum(saved, draft({ update: { minBuild: { ios: 8, android: null } } }))).toEqual([]);
    expect(raisesMinimum(saved, draft())).toEqual([]);
  });
});

describe('minimumReleaseProblems', () => {
  it('blocks a new hard gate without a confirmed published build', () => {
    const next = draft({ update: { minBuild: { ios: 12, android: null } } });
    expect(minimumReleaseProblems(DEFAULT_APP_CONTROL, next)[0]).toContain('آخر بيلد منشور');
    expect(minimumReleaseProblems(DEFAULT_APP_CONTROL, draft({ update: { minBuild: { ios: 12, android: null }, publishedBuild: { ios: 11, android: null } } }))[0]).toContain('أعلى');
    expect(minimumReleaseProblems(DEFAULT_APP_CONTROL, draft({ update: { minBuild: { ios: 12, android: null }, publishedBuild: { ios: 12, android: null } } }))).toEqual([]);
    expect(minimumReleaseProblems(next, next)).toEqual([]);
  });

  it('requires a real store host for a newly raised hard gate', () => {
    const update = { minBuild: { ios: 12, android: null }, publishedBuild: { ios: 12, android: null } };
    expect(minimumReleaseProblems(DEFAULT_APP_CONTROL, draft({ update: { ...update, storeUrl: { ios: 'https://example.com/app', android: '' } } }))[0]).toContain('apps.apple.com');
    expect(minimumReleaseProblems(DEFAULT_APP_CONTROL, draft({ update: { ...update, storeUrl: { ios: 'https://apps.apple.com/app/id123', android: '' } } }))).toEqual([]);
  });

  it('does not allow lowering a published build below an existing mandatory minimum', () => {
    const saved = draft({ update: { minBuild: { ios: 12, android: null }, publishedBuild: { ios: 12, android: null } } });
    const next = draft({ update: { minBuild: { ios: 12, android: null }, publishedBuild: { ios: 11, android: null } } });
    expect(minimumReleaseProblems(saved, next)[0]).toContain('أعلى');
  });
});

describe('maintenanceOff', () => {
  it('stops maintenance without changing other or future fields', () => {
    const active = { enabled: true, startsAt: '2026-11-22', endsAt: '2026-11-23', title: 'صيانة', future: 'keep' };
    expect(maintenanceOff(active)).toEqual({ ...active, enabled: false, startsAt: null, endsAt: null });
    expect(active.enabled).toBe(true);
    expect(maintenanceOff({ enabled: false })).toBeNull();
    expect(maintenanceOff(null)).toBeNull();
  });
});

const huaweiDraft = (huawei: Partial<{ publishedBuild: number | null; minBuild: number | null; recommendedBuild: number | null; storeUrl: string }>, features = DEFAULT_APP_CONTROL.update.features): AppControl => draft({
  update: {
    publishedBuild: { ...DEFAULT_APP_CONTROL.update.publishedBuild, huawei: huawei.publishedBuild ?? null },
    minBuild: { ...DEFAULT_APP_CONTROL.update.minBuild, huawei: huawei.minBuild ?? null },
    recommendedBuild: { ...DEFAULT_APP_CONTROL.update.recommendedBuild, huawei: huawei.recommendedBuild ?? null },
    storeUrl: { ...DEFAULT_APP_CONTROL.update.storeUrl, huawei: huawei.storeUrl ?? '' },
    features,
  },
});

describe('Huawei in the update rules', () => {
  it('a Huawei store address must be https; a recommended build below the forced one is pointless', () => {
    expect(appControlProblems(huaweiDraft({ storeUrl: 'http://appgallery.huawei.com/app/C1' })).join(' ')).toContain('هواوي');
    expect(appControlProblems(huaweiDraft({ storeUrl: 'https://appgallery.huawei.com/app/C1' }))).toEqual([]);
    expect(appControlProblems(huaweiDraft({ minBuild: 9, recommendedBuild: 8 })).join(' ')).toContain('هواوي');
    expect(appControlProblems(huaweiDraft({ minBuild: 9, recommendedBuild: 9 }))).toEqual([]);
  });

  it('a forced update for Huawei needs the published build registered first, and never above it', () => {
    const saved = huaweiDraft({});
    expect(minimumReleaseProblems(saved, huaweiDraft({ minBuild: 5 }))[0]).toContain('هواوي');
    expect(minimumReleaseProblems(saved, huaweiDraft({ minBuild: 5, publishedBuild: 4 }))[0]).toContain('أعلى من آخر بيلد منشور');
    expect(minimumReleaseProblems(saved, huaweiDraft({ minBuild: 5, publishedBuild: 5 }))).toEqual([]);
    // the other platforms' published builds never stand in for Huawei's
    const iosOnly = draft({ update: { publishedBuild: { ...DEFAULT_APP_CONTROL.update.publishedBuild, ios: 50, android: 50 }, minBuild: { ...DEFAULT_APP_CONTROL.update.minBuild, huawei: 5 } } });
    expect(minimumReleaseProblems(saved, iosOnly)[0]).toContain('هواوي');
  });

  it('a forced update names a real AppGallery address only: look-alikes, other stores and plain http are refused', () => {
    const saved = huaweiDraft({});
    const withUrl = (storeUrl: string) => minimumReleaseProblems(saved, huaweiDraft({ minBuild: 5, publishedBuild: 5, storeUrl }));
    expect(withUrl('https://appgallery.huawei.com/app/C100')).toEqual([]);
    expect(withUrl('https://appgallery.cloud.huawei.com/app/C100')).toEqual([]);
    for (const bad of [
      'https://appgallery.huawei.com.evil.example/app/C1', 'https://evil-appgallery.huawei.com/app', 'https://huawei.com/app/C1',
      'https://play.google.com/store/apps/details?id=x', 'https://apps.apple.com/app/id1', 'https://appgallery.huawei.com@evil.example/', 'not a url',
    ]) {
      expect(withUrl(bad).length, bad).toBe(1);
    }
    // Apple and Google keep their own single address
    const ios = (storeUrl: string) => minimumReleaseProblems(draft({}), draft({ update: { publishedBuild: { ...DEFAULT_APP_CONTROL.update.publishedBuild, ios: 5 }, minBuild: { ...DEFAULT_APP_CONTROL.update.minBuild, ios: 5 }, storeUrl: { ...DEFAULT_APP_CONTROL.update.storeUrl, ios: storeUrl } } }));
    expect(ios('https://apps.apple.com/app/id1')).toEqual([]);
    expect(ios('https://appgallery.huawei.com/app/C1').length).toBe(1);
  });

  it('raising Huawei\'s minimum is listed like the other platforms', () => {
    expect(raisesMinimum(huaweiDraft({}), huaweiDraft({ minBuild: 5 }))).toEqual([{ platform: 'huawei', label: 'هواوي', build: 5 }]);
    expect(raisesMinimum(huaweiDraft({ minBuild: 5 }), huaweiDraft({ minBuild: 5 }))).toEqual([]);
    expect(raisesMinimum(huaweiDraft({ minBuild: 5 }), huaweiDraft({ minBuild: 6 }))).toEqual([{ platform: 'huawei', label: 'هواوي', build: 6 }]);
    expect(raisesMinimum(huaweiDraft({ minBuild: 5 }), huaweiDraft({}))).toEqual([]);
  });
});

describe('huaweiFeaturesTurnedOn', () => {
  const on = (iap: boolean, push: boolean, login = false) => huaweiDraft({}, { huaweiIap: iap, huaweiPush: push, huaweiLogin: login });
  it('names only the switches this save turns ON', () => {
    expect(huaweiFeaturesTurnedOn(on(false, false), on(false, false))).toEqual([]);
    expect(huaweiFeaturesTurnedOn(on(false, false), on(true, false))).toEqual(['شراء الكتب الإلكترونية على هواوي']);
    expect(huaweiFeaturesTurnedOn(on(false, false), on(false, true))).toEqual(['إشعارات هواوي']);
    expect(huaweiFeaturesTurnedOn(on(false, false), on(true, true)).length).toBe(2);
    expect(huaweiFeaturesTurnedOn(on(false, false), on(false, false, true))).toEqual(['الدخول السريع بحساب HUAWEI ID']);
    expect(huaweiFeaturesTurnedOn(on(false, false), on(true, true, true)).length).toBe(3);
  });
  it('a switch that was already on, or is being turned off, asks nothing', () => {
    expect(huaweiFeaturesTurnedOn(on(true, true), on(true, true))).toEqual([]);
    expect(huaweiFeaturesTurnedOn(on(true, true), on(false, false))).toEqual([]);
    expect(huaweiFeaturesTurnedOn(on(true, false), on(true, true))).toEqual(['إشعارات هواوي']);
    expect(huaweiFeaturesTurnedOn(on(true, true, true), on(true, true, true))).toEqual([]);
    expect(huaweiFeaturesTurnedOn(on(true, true, true), on(true, true, false))).toEqual([]);
    expect(huaweiFeaturesTurnedOn(on(true, true, false), on(true, true, true))).toEqual(['الدخول السريع بحساب HUAWEI ID']);
  });
});

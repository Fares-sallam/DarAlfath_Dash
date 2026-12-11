// The form for «التحكم في التطبيق» as plain data: what stops a half-finished setting from being saved (reading what is saved
// silently drops a bad address or an empty pop-up, so the form has to say so first), and the pieces the form computes.
// Pure, so it is tested without a screen.
import {
  BUTTON_MAX, MESSAGE_MAX, TITLE_MAX, cleanStoreUrl, newCampaignId, safeAppLink, safeImageUrl,
  type AppControl, type PopupSettings,
} from '@/lib/appControl';

/** What is wrong with the form, in the owner's words; empty when it can be saved. */
export function appControlProblems(draft: AppControl): string[] {
  const problems: string[] = [];
  const m = draft.maintenance;
  const p = draft.popup;
  const u = draft.update;

  if (m.startsAt && m.endsAt && Date.parse(m.endsAt) <= Date.parse(m.startsAt)) problems.push('الصيانة: وقت النهاية لازم يكون بعد وقت البداية.');
  if (m.title.length > TITLE_MAX || m.titleEn.length > TITLE_MAX) problems.push(`الصيانة: العنوان أطول من ${TITLE_MAX} حرف.`);
  if (m.message.length > MESSAGE_MAX || m.messageEn.length > MESSAGE_MAX) problems.push(`الصيانة: الرسالة أطول من ${MESSAGE_MAX} حرف.`);

  for (const [label, value] of [['iOS', u.storeUrl.ios], ['أندرويد', u.storeUrl.android], ['هواوي', u.storeUrl.huawei]] as const) {
    if (value.trim() !== '' && cleanStoreUrl(value) === '') problems.push(`التحديث: رابط المتجر لـ ${label} لازم يبدأ بـ https://`);
  }
  for (const [label, key] of [['iOS', 'ios'], ['أندرويد', 'android'], ['هواوي', 'huawei']] as const) {
    const min = u.minBuild[key];
    const rec = u.recommendedBuild[key];
    if (min !== null && rec !== null && rec < min) problems.push(`التحديث (${label}): رقم «مقترح» أقل من «إجباري»، فمالوش لازمة.`);
  }

  if (p.startsAt && p.endsAt && Date.parse(p.endsAt) <= Date.parse(p.startsAt)) problems.push('النافذة: وقت النهاية لازم يكون بعد وقت البداية.');
  if (p.enabled) {
    if (!p.title.trim() && !p.message.trim() && !p.imageUrl) problems.push('النافذة: اكتب عنوان أو رسالة أو حط صورة.');
  }
  if (p.title.length > TITLE_MAX || p.titleEn.length > TITLE_MAX) problems.push(`النافذة: العنوان أطول من ${TITLE_MAX} حرف.`);
  if (p.message.length > MESSAGE_MAX || p.messageEn.length > MESSAGE_MAX) problems.push(`النافذة: الرسالة أطول من ${MESSAGE_MAX} حرف.`);
  if (p.buttonLabel.length > BUTTON_MAX || p.buttonLabelEn.length > BUTTON_MAX) problems.push(`النافذة: كلمة الزر أطول من ${BUTTON_MAX} حرف.`);
  if (p.linkUrl && p.linkUrl.trim() !== '' && safeAppLink(p.linkUrl) === null) problems.push('النافذة: الرابط لازم يبدأ بـ / (صفحة جوه التطبيق) أو https://');
  if (p.imageUrl && p.imageUrl.trim() !== '' && safeImageUrl(p.imageUrl) === null) problems.push('النافذة: رابط الصورة لازم يبدأ بـ https://');

  return problems;
}

/** The pop-up as it is saved: a switched-on pop-up always has a campaign (a fresh one when it never had one). */
export function withCampaign(popup: PopupSettings, now: number = Date.now(), random: () => number = Math.random): PopupSettings {
  return popup.enabled && !popup.campaign ? { ...popup, campaign: newCampaignId(now, random) } : popup;
}

/** Does saving raise a minimum build that was lower (or absent) before: the one change that can lock people out. */
export function raisesMinimum(saved: AppControl, draft: AppControl): { platform: 'ios' | 'android' | 'huawei'; label: string; build: number }[] {
  const out: { platform: 'ios' | 'android' | 'huawei'; label: string; build: number }[] = [];
  for (const [platform, label] of [['ios', 'iOS'], ['android', 'أندرويد'], ['huawei', 'هواوي']] as const) {
    const next = draft.update.minBuild[platform];
    const before = saved.update.minBuild[platform];
    if (next !== null && (before === null || next > before)) out.push({ platform, label, build: next });
  }
  return out;
}

/** The Huawei switches this save turns ON (they ship off until a real Huawei phone has proved them): the app asks before opening one. */
export function huaweiFeaturesTurnedOn(saved: AppControl, draft: AppControl): string[] {
  const out: string[] = [];
  if (draft.update.features.huaweiIap && !saved.update.features.huaweiIap) out.push('شراء الكتب الإلكترونية على هواوي');
  if (draft.update.features.huaweiPush && !saved.update.features.huaweiPush) out.push('إشعارات هواوي');
  if (draft.update.features.huaweiLogin && !saved.update.features.huaweiLogin) out.push('الدخول السريع بحساب HUAWEI ID');
  return out;
}

/** The only addresses a store link may point to: a forced-update screen must never send customers anywhere else. */
const STORE_HOSTS = {
  ios: ['apps.apple.com'],
  android: ['play.google.com'],
  huawei: ['appgallery.huawei.com', 'appgallery.cloud.huawei.com'],
} as const;

/** A new hard gate, or a changed published-build claim, must remain internally consistent. */
export function minimumReleaseProblems(saved: AppControl, draft: AppControl): string[] {
  return ([['ios', 'iOS'], ['android', 'أندرويد'], ['huawei', 'هواوي']] as const).flatMap(([platform, label]) => {
    const build = draft.update.minBuild[platform];
    if (build === null) return [];
    const newlyRaised = raisesMinimum(saved, draft).some((entry) => entry.platform === platform);
    const publishedChanged = saved.update.publishedBuild[platform] !== draft.update.publishedBuild[platform];
    const storeChanged = saved.update.storeUrl[platform] !== draft.update.storeUrl[platform];
    if (!newlyRaised && !publishedChanged && !storeChanged) return [];
    const published = draft.update.publishedBuild[platform];
    if (published === null) return [`التحديث (${label}): سجّل رقم آخر بيلد منشور قبل تشغيل التحديث الإجباري.`];
    if (build > published) return [`التحديث (${label}): الحد الإجباري ${build} أعلى من آخر بيلد منشور ${published}.`];
    const storeUrl = draft.update.storeUrl[platform];
    const allowedHosts = STORE_HOSTS[platform];
    if (storeUrl) {
      try {
        if (!(allowedHosts as readonly string[]).includes(new URL(storeUrl).hostname)) return [`التحديث (${label}): رابط المتجر لازم يكون على ${allowedHosts[0]}.`];
      } catch {
        return [`التحديث (${label}): رابط المتجر غير صالح.`];
      }
    }
    return [];
  });
}

/** Emergency stop changes only maintenance, retaining any fields a newer app may have added. */
export function maintenanceOff(raw: unknown): Record<string, unknown> | null {
  const maintenance = raw && typeof raw === 'object' && !Array.isArray(raw)
    ? raw as Record<string, unknown>
    : {};
  return maintenance.enabled === true
    ? { ...maintenance, enabled: false, startsAt: null, endsAt: null }
    : null;
}

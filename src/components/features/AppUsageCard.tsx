import { AlertCircle, Smartphone } from 'lucide-react';
import { useAppUsage } from '@/hooks/useAppUsage';
import { appSharePercent } from '@/lib/appUsage';

function Stat({ label, value, testId, loading }: { label: string; value: number; testId: string; loading: boolean }) {
  return (
    <div className="rounded-xl bg-gray-50 px-3 py-2.5 text-right">
      {loading ? (
        <div className="h-6 w-10 rounded bg-gray-100 animate-pulse mb-1" />
      ) : (
        <p className="text-lg font-black text-gray-800" data-testid={testId} data-value={value}>{value.toLocaleString()}</p>
      )}
      <p className="text-[11px] text-gray-500 leading-snug">{label}</p>
    </div>
  );
}

/**
 * How many customers use the mobile app: the number, its share of all customers, the platforms, and who was active lately.
 * Shown on the home and on «إدارة العملاء». The count comes from app logins and notification registrations, so it is a floor.
 */
export default function AppUsageCard() {
  const { data, isLoading, isError } = useAppUsage();
  const usage = data ?? null;

  return (
    <section className="bg-white rounded-2xl p-5 shadow-sm mb-6" data-testid="app-usage-card" aria-label="عملاء التطبيق">
      <div className="flex flex-col lg:flex-row lg:items-center gap-5">
        <div className="flex items-center gap-4 lg:min-w-[260px]">
          <div className="w-12 h-12 rounded-2xl bg-teal-50 flex items-center justify-center shrink-0">
            <Smartphone size={22} className="text-teal-700" />
          </div>
          <div className="text-right">
            <p className="text-sm text-gray-500">عملاء التطبيق</p>
            {isLoading ? (
              <div className="h-8 w-24 rounded-lg bg-gray-100 animate-pulse mt-1" />
            ) : usage ? (
              <p className="text-3xl font-black text-gray-800" data-testid="app-usage-total" data-value={usage.appCustomers}>
                {usage.appCustomers.toLocaleString()}
                <span className="text-sm font-semibold text-gray-400 ms-2" data-testid="app-usage-share">
                  من {usage.customersTotal.toLocaleString()} عميل · {appSharePercent(usage).toLocaleString()}٪
                </span>
              </p>
            ) : (
              <p className="flex items-center gap-1.5 text-sm text-red-400 mt-1" data-testid="app-usage-error">
                <AlertCircle size={15} /> تعذّر تحميل أعداد التطبيق
              </p>
            )}
          </div>
        </div>

        {!isError && (
          <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-5 gap-3 flex-1">
            <Stat label="على أندرويد" value={usage?.android ?? 0} testId="app-usage-android" loading={isLoading} />
            <Stat label="على آيفون" value={usage?.ios ?? 0} testId="app-usage-ios" loading={isLoading} />
            {(usage?.huawei ?? 0) > 0 && <Stat label="على هواوي" value={usage?.huawei ?? 0} testId="app-usage-huawei" loading={isLoading} />}
            <Stat label="نشطين آخر ٧ أيام" value={usage?.active7d ?? 0} testId="app-usage-active7" loading={isLoading} />
            <Stat label="جدد آخر ٣٠ يوم" value={usage?.new30d ?? 0} testId="app-usage-new30" loading={isLoading} />
          </div>
        )}
      </div>

      {usage && usage.staffInApp > 0 && (
        <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-600" data-testid="app-usage-staff" data-value={usage.staffInApp}>
          <span className="font-semibold">فريق العمل على التطبيق ({usage.staffInApp.toLocaleString()}):</span>
          <span data-testid="app-usage-staff-android" data-value={usage.staffAndroid}>{usage.staffAndroid.toLocaleString()} على أندرويد</span>
          <span aria-hidden="true">·</span>
          <span data-testid="app-usage-staff-ios" data-value={usage.staffIos}>{usage.staffIos.toLocaleString()} على آيفون</span>
          {usage.staffHuawei > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span data-testid="app-usage-staff-huawei" data-value={usage.staffHuawei}>{usage.staffHuawei.toLocaleString()} على هواوي</span>
            </>
          )}
          <span className="text-gray-400">(مش محسوبين في عدد العملاء)</span>
        </p>
      )}

      {/* Only once the app itself has started reporting (a build with the reporting is out): before that this would read as «0 signed up». */}
      {usage && usage.recorded > 0 && (
        <p className="mt-2 text-xs text-gray-600" data-testid="app-usage-registered" data-value={usage.registeredInApp}>
          <span className="font-semibold">سجّلوا حساباتهم من التطبيق: {usage.registeredInApp.toLocaleString()}</span>
          <span className="text-gray-400"> (من {usage.recorded.toLocaleString()} عميل التطبيق نفسه بلّغ عنهم)</span>
        </p>
      )}

      {usage && (
        <p className="text-[11px] text-gray-400 mt-2 leading-relaxed" data-testid="app-usage-note">
          الرقم تقريبي (أقل من الحقيقي غالبًا): بيتحسب من تسجيلات الدخول من التطبيق وأجهزة الإشعارات، وعميل خرج ورفض الإشعارات مش بيظهر.
          {usage.both > 0 && ` ${usage.both.toLocaleString()} عميل بيستخدم الاتنين.`}
        </p>
      )}
    </section>
  );
}

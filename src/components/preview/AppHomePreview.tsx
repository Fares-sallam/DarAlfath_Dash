import { useMemo, useState } from 'react';
import { Sun, Moon } from 'lucide-react';
import LiveFrame from './LiveFrame';
import { APP_PREVIEW_URL, APP_PREVIEW_READY, appOrigin, buildAppMessage } from '@/lib/livePreview';
import type { AppControl } from '@/lib/appControl';
import type { HomeLayoutRow } from '@/lib/homeBlocks';

export default function AppHomePreview({ rows, control }: { rows: HomeLayoutRow[]; control: AppControl }) {
  const [dark, setDark] = useState(false);
  const message = useMemo(() => buildAppMessage({ homeRows: rows, control, screen: 'home', bookId: null,
    platform: 'ios', language: 'ar', dark }), [rows, control, dark]);
  return <div className="space-y-2"><div className="flex gap-2"><button type="button" className="inline-flex h-9 w-9 items-center justify-center rounded border border-gray-200 aria-pressed:bg-teal-50" title="نهاري" aria-label="نهاري" aria-pressed={!dark} onClick={() => setDark(false)}><Sun size={18} /></button><button type="button" className="inline-flex h-9 w-9 items-center justify-center rounded border border-gray-200 aria-pressed:bg-teal-50" data-testid="app-home-dark" title="ليلي" aria-label="ليلي" aria-pressed={dark} onClick={() => setDark(true)}><Moon size={18} /></button></div><LiveFrame testId="app-home-frame" title="معاينة الصفحة الرئيسية للتطبيق"
    src={APP_PREVIEW_URL + '/'} origin={appOrigin} readyType={APP_PREVIEW_READY}
    message={message} width={390} height={700} phone /></div>;
}

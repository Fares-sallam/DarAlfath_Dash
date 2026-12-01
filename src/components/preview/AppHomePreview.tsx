import { useMemo } from 'react';
import LiveFrame from './LiveFrame';
import { APP_PREVIEW_URL, APP_PREVIEW_READY, appOrigin, buildAppMessage } from '@/lib/livePreview';
import type { AppControl } from '@/lib/appControl';
import type { HomeLayoutRow } from '@/lib/homeBlocks';

export default function AppHomePreview({ rows, control }: { rows: HomeLayoutRow[]; control: AppControl }) {
  const message = useMemo(() => buildAppMessage({ homeRows: rows, control, screen: 'home', bookId: null,
    platform: 'ios', language: 'ar', dark: false }), [rows, control]);
  return <LiveFrame testId="app-home-frame" title="معاينة الصفحة الرئيسية للتطبيق"
    src={APP_PREVIEW_URL + '/'} origin={appOrigin} readyType={APP_PREVIEW_READY}
    message={message} width={390} height={700} phone />;
}

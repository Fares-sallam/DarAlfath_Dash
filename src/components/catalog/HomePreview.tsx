import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ExternalLink, Loader2, Monitor, Moon, Smartphone, Sun } from 'lucide-react';
import AppHomePreview from '@/components/preview/AppHomePreview';
import { useAppControlAdmin } from '@/hooks/useAppControl';
import { useHomeLayoutRows } from '@/hooks/useHomeShelves';
import { DEFAULT_APP_CONTROL } from '@/lib/appControl';
import { mergePhoneRows } from '@/lib/homeBlocks';
import { useCountries } from '@/hooks/useSettings';
import { fromLocalInput } from '@/lib/homeBlockDraft';
import { rowsFor, type HomeBlock, type HomeChannel, type HomeLayoutRow } from '@/lib/homeBlocks';
import { STOREFRONT_URL } from '@/lib/storefront';

/** The messages between the dashboard and the website's preview page (the same names on the website's side). */
export const PREVIEW_MESSAGE = 'daralfath:home-preview';
export const PREVIEW_READY = 'daralfath:home-preview-ready';
export const PREVIEW_PATH = '/?preview=home';

const storeOrigin = (() => {
  try { return new URL(STOREFRONT_URL).origin; } catch { return ''; }
})();
const previewUrl = `${STOREFRONT_URL}${PREVIEW_PATH}`;
const DESKTOP_WIDTH = 1280;
const FRAME_HEIGHT = 720;
const READY_WAIT_MS = 9000;

interface Props {
  channel: HomeChannel;
  /** the blocks as they would be if the open form were saved */
  blocks: HomeBlock[];
  /** the rows of the other pages' strips (kept as saved) */
  extraRows: HomeLayoutRow[];
  /** the block the preview scrolls to (the one being edited) */
  focus: string | null;
  /** the website's frame width: a phone's or a computer's (the editor widens the column for a computer) */
  device: 'mobile' | 'desktop';
  onDeviceChange: (device: 'mobile' | 'desktop') => void;
}

/**
 * The home page as the visitors will see it, next to the editor. The website: the real page in a frame (phone or computer
 * width), fed the unsaved rows by message, with the country and the date to look at it «as of» (for blocks with dates).
 * The app: the app's own home page in a phone-shaped frame, fed the unsaved rows by message.
 */
export default function HomePreview({ channel, blocks, extraRows, focus, device, onDeviceChange }: Props) {
  const { data: countries = [] } = useCountries();
  const [country, setCountry] = useState('');
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [at, setAt] = useState('');
  const isApp = channel === 'app';
  const control = useAppControlAdmin();
  const webRows = useHomeLayoutRows('web');
  const effectiveRows = mergePhoneRows(webRows.data ?? [], rowsFor(blocks), control.data?.control.mirrorWeb === true);
  const atIso = fromLocalInput(at);

  return (
    <aside className="bg-white rounded-2xl shadow-sm overflow-hidden" data-dock-shell data-testid="home-preview" data-channel={channel}>
      <div className="p-4 border-b border-gray-50 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h3 className="text-base font-bold text-gray-800">{isApp ? 'معاينة التطبيق' : 'معاينة الموقع'}</h3>
          {!isApp && (
            <div className="flex rounded-xl bg-gray-100 p-0.5" role="group" aria-label="الوضع">
              <button type="button" onClick={() => setTheme('light')} aria-pressed={theme === 'light'} data-testid="preview-light"
                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 ${theme === 'light' ? 'bg-white shadow text-blue-700' : 'text-gray-500'}`}><Sun size={13} /> فاتح</button>
              <button type="button" onClick={() => setTheme('dark')} aria-pressed={theme === 'dark'} data-testid="preview-dark"
                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 ${theme === 'dark' ? 'bg-white shadow text-blue-700' : 'text-gray-500'}`}><Moon size={13} /> داكن</button>
            </div>
          )}
          {!isApp && (
            <div className="flex rounded-xl bg-gray-100 p-0.5" role="group" aria-label="حجم الشاشة">
              <button type="button" onClick={() => onDeviceChange('mobile')} aria-pressed={device === 'mobile'} data-testid="preview-mobile"
                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 ${device === 'mobile' ? 'bg-white shadow text-blue-700' : 'text-gray-500'}`}><Smartphone size={13} /> موبايل</button>
              <button type="button" onClick={() => onDeviceChange('desktop')} aria-pressed={device === 'desktop'} data-testid="preview-desktop"
                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 ${device === 'desktop' ? 'bg-white shadow text-blue-700' : 'text-gray-500'}`}><Monitor size={13} /> كمبيوتر</button>
            </div>
          )}
        </div>
        {!isApp && <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className="block text-[11px] font-semibold text-gray-500 mb-1">دولة الزائر</span>
            <select value={country} onChange={(e) => setCountry(e.target.value)} className="input-field !py-1.5 text-sm" data-testid="preview-country">
              <option value="">الافتراضية</option>
              {countries.map((c) => <option key={c.id} value={c.code.toUpperCase()}>{c.name}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="block text-[11px] font-semibold text-gray-500 mb-1">شوفها بتاريخ</span>
            <div className="flex gap-1">
              <input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} className="input-field !py-1.5 text-sm flex-1 min-w-0" data-testid="preview-at" />
              {at && <button type="button" onClick={() => setAt('')} className="btn-secondary !px-2 text-xs" data-testid="preview-now">دلوقتي</button>}
            </div>
          </label>
        </div>}
      </div>
      {isApp
        ? <div className="p-4"><AppHomePreview rows={effectiveRows} control={control.data?.control ?? DEFAULT_APP_CONTROL} /></div>
        : <WebFrame device={device} blocks={blocks} extraRows={extraRows} focus={focus} country={country} at={atIso} theme={theme} />}
    </aside>
  );
}

// ─── The website: the real page in a frame ────────────────────────────────────────────────────────────────────────────────

function WebFrame({ device, blocks, extraRows, focus, country, at, theme }: { device: 'mobile' | 'desktop'; blocks: HomeBlock[]; extraRows: HomeLayoutRow[]; focus: string | null; country: string; at: string | null; theme: 'light' | 'dark' }) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const popupRef = useRef<Window | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [ticks, setTicks] = useState(0);
  const [failed, setFailed] = useState(false);
  const [boxWidth, setBoxWidth] = useState(0);
  const rows = useMemo(() => [...rowsFor(blocks), ...extraRows], [blocks, extraRows]);

  // the page says it is ready (again after every reload of the frame or of a separate window)
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== storeOrigin) return;
      if (event.data && typeof event.data === 'object' && (event.data as { type?: string }).type === PREVIEW_READY) {
        setFailed(false);
        setTicks((n) => n + 1);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);
  useEffect(() => {
    if (ticks > 0) return undefined;
    const id = window.setTimeout(() => setFailed(true), READY_WAIT_MS);
    return () => window.clearTimeout(id);
  }, [ticks]);

  // the rows (and the country, the date, where to scroll) are sent whenever any of them changes
  useEffect(() => {
    if (ticks === 0) return undefined;
    const id = window.setTimeout(() => {
      const message = { type: PREVIEW_MESSAGE, rows, now: at, country: country || null, scrollTo: focus, theme };
      const windows = [frameRef.current?.contentWindow, popupRef.current && !popupRef.current.closed ? popupRef.current : null];
      for (const target of windows) target?.postMessage(message, storeOrigin);
    }, 200);
    return () => window.clearTimeout(id);
  }, [ticks, rows, at, country, focus, theme]);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return undefined;
    const observer = new ResizeObserver(([entry]) => setBoxWidth(entry.contentRect.width));
    observer.observe(el);
    setBoxWidth(el.clientWidth);
    return () => observer.disconnect();
  }, [device]);

  const openWindow = useCallback(() => {
    popupRef.current = window.open(previewUrl, 'daralfath-home-preview', 'popup,width=460,height=900');
  }, []);

  const mobile = device === 'mobile';
  const scale = mobile ? 1 : Math.min(1, boxWidth > 0 ? boxWidth / DESKTOP_WIDTH : 0.35);
  const frameWidth = mobile ? 390 : DESKTOP_WIDTH;
  const frameHeight = mobile ? FRAME_HEIGHT : Math.round(FRAME_HEIGHT / scale);

  return (
    <div className="p-4 space-y-3">
      <div ref={boxRef} className="relative mx-auto overflow-hidden rounded-xl border border-gray-200 bg-gray-50" dir="ltr"
        style={{ width: mobile ? 392 : '100%', maxWidth: '100%', height: mobile ? FRAME_HEIGHT : Math.round(FRAME_HEIGHT) }}>
        <iframe
          ref={frameRef}
          title="معاينة الصفحة الرئيسية"
          src={previewUrl}
          sandbox="allow-scripts allow-same-origin"
          data-testid="preview-frame"
          style={{ width: frameWidth, height: frameHeight, border: 0, transform: `scale(${scale})`, transformOrigin: 'top left', background: '#fff' }}
        />
        {ticks === 0 && !failed && (
          <div className="absolute inset-0 flex items-center justify-center text-gray-400 bg-white/70" data-testid="preview-loading"><Loader2 className="animate-spin" /></div>
        )}
      </div>
      {failed && (
        <p className="text-xs text-amber-700 bg-amber-50 rounded-xl px-3 py-2" data-testid="preview-failed">
          المعاينة ما ردّتش في الوقت المناسب (ممكن المتصفح بيمنع إطار الموقع). افتحها في نافذة مستقلة وهتتحدّث برضه وإنت بتعدّل.
        </p>
      )}
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] text-gray-400">التعديلات اللي في الفورم بتظهر هنا قبل الحفظ.</p>
        <button type="button" onClick={openWindow} className="btn-secondary !px-2.5 text-xs flex items-center gap-1 whitespace-nowrap" data-testid="preview-popup"><ExternalLink size={12} /> نافذة مستقلة</button>
      </div>
    </div>
  );
}

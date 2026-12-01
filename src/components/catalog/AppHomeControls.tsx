import { useEffect, useMemo, useState } from 'react';
import { Save } from 'lucide-react';
import { Switch } from '@/components/ads/CategoryBarSection';
import { Field, ScheduleFields, field } from '@/components/links/admin/ui';
import { useApplyHomeLayout, useHomeLayoutRows } from '@/hooks/useHomeShelves';
import { mergePhoneRows, resolveHomeBlocks, rowsFor } from '@/lib/homeBlocks';
import type { AppControl } from '@/lib/appControl';
import AppHomePreview from '@/components/preview/AppHomePreview';

/** Edits the exact home-layout row, never a second all-books setting. */
export default function AppHomeControls({ control, onMirrorChange, mirrorSupported = true }: { control: AppControl; onMirrorChange: (on: boolean) => void; mirrorSupported?: boolean }) {
  const app = useHomeLayoutRows('app');
  const web = useHomeLayoutRows('web');
  const apply = useApplyHomeLayout();
  const saved = useMemo(() => rowsFor(resolveHomeBlocks(app.data ?? [], 'app')).find(r => r.section_key === 'all-books')!, [app.data]);
  const [draft, setDraft] = useState(saved);
  const [dirty, setDirty] = useState(false);
  useEffect(() => { if (!dirty) setDraft(saved); }, [saved, dirty]);
  const patch = (next: Partial<typeof draft>) => { setDraft(d => ({ ...d, ...next })); setDirty(true); };
  const appRows = useMemo(() => [...(app.data ?? []).filter(r => r.section_key !== 'all-books'), draft], [app.data, draft]);
  const effective = useMemo(() => mergePhoneRows(web.data ?? [], appRows, control.mirrorWeb), [web.data, appRows, control.mirrorWeb]);
  return <section className="space-y-4" data-testid="app-home-controls">
    <div className="border-b pb-4 space-y-3">
      <h2 className="font-bold text-gray-800">ترتيب التطبيق مثل الموقع</h2>
      <p className="text-sm text-gray-600">التطبيق يتبع ترتيب بلوكات الموقع والكتب والسلاسل والتصنيفات والقوائم. المكتبة الإلكترونية وجميع الكتب يفضلوا خاصين بالتطبيق، وجميع الكتب دايمًا في الآخر. لو قفلت الاختيار، يرجع لترتيب التطبيق المستقل.</p>
      <Switch checked={control.mirrorWeb} disabled={!mirrorSupported} onChange={onMirrorChange} label="ترتيب التطبيق مثل الموقع" />
      {!mirrorSupported && <p role="status" data-testid="mirror-migration-needed" className="text-sm text-amber-700">تفعيل ترتيب الموقع محتاج تحديث قاعدة البيانات. باقي إعدادات التطبيق شغّالة عادي.</p>}
    </div>
    <div className="space-y-3" data-testid="app-all-books-control">
      <h2 className="font-bold text-gray-800">جميع الكتب في التطبيق</h2>
      <Switch checked={draft.visible !== false} onChange={visible => patch({ visible })} label="إظهار جميع الكتب في التطبيق" />
      <Field label="العنوان"><input className={field} aria-label="عنوان جميع الكتب" value={draft.title_ar ?? ''} placeholder="جميع الكتب" maxLength={120} onChange={e => patch({ title_ar: e.target.value || null })} /></Field>
      <ScheduleFields startsAt={draft.starts_at ?? null} endsAt={draft.ends_at ?? null} onChange={patch} />
      <button type="button" data-testid="save-all-books" disabled={!dirty || app.isLoading || app.isError || apply.isPending || !!(draft.starts_at && draft.ends_at && draft.ends_at <= draft.starts_at)}
        className="flex gap-2 items-center text-sm text-blue-700 disabled:opacity-40"
        onClick={() => apply.mutate({ channel: 'app', rows: [draft], remove: [] }, { onSuccess: () => setDirty(false) })}><Save size={16} /> حفظ جميع الكتب</button>
      {app.isError && <p role="alert">تعذّر تحميل ترتيب التطبيق. حدّث الصفحة قبل الحفظ.</p>}
    </div>
    <AppHomePreview rows={effective} control={control} />
  </section>;
}

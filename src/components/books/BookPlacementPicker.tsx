import { useMemo, useState } from 'react';
import { ChevronDown, Search, Star, X } from 'lucide-react';
import type { CatalogNode, ProductLink } from '@/lib/catalogTree';
import { bookPlacement, indexNodes } from '@/lib/bookPlacement';
import { PlaceChip } from '@/components/catalog/PlacementChips';
import { buildPlacementPicker, itemMatches, type PickerItem } from '@/lib/placementPicker';

export interface PlacementValue {
  categoryId: string;
  extraIds: string[];
  seriesIds: string[];
}

interface Named { id: string; name: string }

interface Props {
  nodes: readonly CatalogNode[];
  categories: readonly Named[];
  series: readonly Named[];
  value: PlacementValue;
  onChange: (next: PlacementValue) => void;
}

const TYPE_TAG: Record<string, string> = { collection: 'مجموعة', series: 'سلسلة', category: '' };

/**
 * Where a book sits, in one place: what it is filed under (with the section it ends up in, worked out from its category), and what
 * can be chosen — the categories grouped under the section they sit in, then the series. A section has no row in the tables the form
 * saves to, so it is shown, never picked: a book is under a section through its category.
 */
export default function BookPlacementPicker({ nodes, categories, series, value, onChange }: Props) {
  const [query, setQuery] = useState('');
  const [manual, setManual] = useState<Record<string, boolean>>({});

  const byId = useMemo(() => indexNodes([...nodes]), [nodes]);
  const data = useMemo(
    () => buildPlacementPicker(nodes, categories, series, value.seriesIds),
    [nodes, categories, series, value.seriesIds],
  );
  const nameOf = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of categories) map.set(c.id, c.name);
    for (const s of series) map.set(s.id, s.name);
    for (const n of nodes) map.set(n.id, n.name_ar);
    return map;
  }, [nodes, categories, series]);

  // the path the book will show under, worked out the way the books list does it
  const place = useMemo(() => {
    const links: ProductLink[] = [];
    const add = (node_id: string, is_primary: boolean) => links.push({ product_id: 'form', node_id, is_primary, sort_order: 0 });
    if (value.categoryId) add(value.categoryId, true);
    value.extraIds.filter((id) => id !== value.categoryId).forEach((id) => add(id, false));
    value.seriesIds.forEach((id) => add(id, false));
    return bookPlacement(links, byId);
  }, [value, byId]);

  const chosen = (id: string) => id === value.categoryId || value.extraIds.includes(id);
  const setPrimary = (id: string) =>
    onChange({ ...value, categoryId: id, extraIds: value.extraIds.filter((x) => x !== id) });
  const toggleExtra = (id: string) =>
    onChange({
      ...value,
      extraIds: value.extraIds.includes(id) ? value.extraIds.filter((x) => x !== id) : [...value.extraIds, id],
    });
  const toggleSeries = (id: string) =>
    onChange({
      ...value,
      seriesIds: value.seriesIds.includes(id) ? value.seriesIds.filter((x) => x !== id) : [...value.seriesIds, id],
    });

  const searching = query.trim() !== '';
  const label = (id: string) => nameOf.get(id) ?? '—';

  const Remove = ({ onClick, what }: { onClick: () => void; what: string }) => (
    <button type="button" onClick={onClick} aria-label={`إزالة ${what}`} className="p-0.5 rounded-full text-gray-400 hover:text-red-600 hover:bg-red-50">
      <X size={12} />
    </button>
  );

  return (
    <div className="space-y-3" data-testid="placement-picker">
      <div>
        <label className="block text-sm font-semibold text-gray-700 mb-1.5">
          مكان الكتاب <span className="text-xs font-normal text-gray-400">(القسم بيتحدد من تصنيف الكتاب، فاختار التصنيف تحت القسم اللي عايزه)</span>
        </label>
        <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-gray-200 bg-gray-50/60 p-3 min-h-[48px]" data-testid="placement-summary">
          {place.sections.map((n) => <PlaceChip key={`sec-${n.id}`} kind="section">{n.name_ar}</PlaceChip>)}
          {value.categoryId ? (
            <span className="inline-flex items-center gap-1" data-testid="summary-primary">
              <PlaceChip kind="primary">{label(value.categoryId)}</PlaceChip>
              <Remove what={label(value.categoryId)} onClick={() => onChange({ ...value, categoryId: '' })} />
            </span>
          ) : (
            <span className="text-[11px] px-2 py-0.5 rounded-md bg-red-50 text-red-500" data-testid="summary-no-primary">لسه ما اخترتش تصنيف أساسي</span>
          )}
          {value.extraIds.filter((id) => id !== value.categoryId).map((id) => (
            <span key={id} className="inline-flex items-center gap-1" data-testid="summary-extra">
              <PlaceChip kind="extra">{label(id)}</PlaceChip>
              <Remove what={label(id)} onClick={() => toggleExtra(id)} />
            </span>
          ))}
          {value.seriesIds.map((id) => (
            <span key={id} className="inline-flex items-center gap-1" data-testid="summary-series">
              <PlaceChip kind="series">{label(id)}</PlaceChip>
              <Remove what={label(id)} onClick={() => toggleSeries(id)} />
            </span>
          ))}
          {place.inheritedSeries.map((n) => <PlaceChip key={`si-${n.id}`} kind="series-inherited">{n.name_ar}</PlaceChip>)}
        </div>
      </div>

      <div>
        <div className="relative mb-2">
          <Search size={15} className="absolute top-1/2 -translate-y-1/2 start-3 text-gray-400 pointer-events-none" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="ابحث عن تصنيف أو مجموعة…"
            className="input-field ps-9"
            data-testid="placement-search"
          />
        </div>

        <div className="rounded-xl border border-gray-200 divide-y divide-gray-100 overflow-hidden" data-testid="placement-groups">
          {data.groups.map((group) => {
            const items = group.items.filter((item) => itemMatches(item, query));
            if (searching && items.length === 0) return null;
            const selectedCount = group.items.filter((item) => chosen(item.id)).length;
            const open = manual[group.key] ?? (searching ? true : selectedCount > 0);
            return (
              <div key={group.key} data-testid={`placement-group-${group.key}`} data-open={open ? 'true' : 'false'}>
                <button
                  type="button"
                  onClick={() => setManual((m) => ({ ...m, [group.key]: !open }))}
                  aria-expanded={open}
                  className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-start bg-violet-50/60 hover:bg-violet-50"
                  data-testid={`placement-group-toggle-${group.key}`}
                >
                  <span className="flex items-center gap-2 text-sm font-bold text-violet-800">
                    <span className="text-[10px] font-semibold rounded bg-violet-200/70 px-1.5 py-0.5">{group.key === 'none' ? 'بلا قسم' : 'قسم'}</span>
                    {group.title}
                    <span className="text-xs font-normal text-gray-400">({group.items.length})</span>
                    {selectedCount > 0 && <span className="text-xs font-semibold text-emerald-700">{selectedCount} مختار</span>}
                  </span>
                  <ChevronDown size={16} className={`text-violet-700 transition-transform ${open ? 'rotate-180' : ''}`} />
                </button>
                {open && (
                  <ul className="divide-y divide-gray-50">
                    {items.map((item) => <Row key={item.id} item={item} primary={item.id === value.categoryId} extra={value.extraIds.includes(item.id)} onPrimary={() => setPrimary(item.id)} onExtra={() => toggleExtra(item.id)} />)}
                  </ul>
                )}
              </div>
            );
          })}
          {data.groups.length === 0 && <p className="px-3 py-3 text-xs text-gray-400">مفيش تصنيفات لسه، أضف من «السلاسل والتصنيفات».</p>}
          {searching && data.groups.every((g) => g.items.every((item) => !itemMatches(item, query))) && data.groups.length > 0 && (
            <p className="px-3 py-3 text-xs text-gray-400" data-testid="placement-no-match">مفيش نتيجة لـ «{query.trim()}».</p>
          )}
        </div>
      </div>

      {data.series.length > 0 && (
        <div>
          <label className="block text-sm font-semibold text-gray-700 mb-1.5">
            السلاسل <span className="text-xs font-normal text-gray-400">(اختياري، كذا واحدة)</span>
          </label>
          <div className="flex flex-wrap gap-2">
            {data.series.map((s) => {
              const selected = value.seriesIds.includes(s.id);
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => toggleSeries(s.id)}
                  aria-pressed={selected}
                  data-testid={`place-series-${s.id}`}
                  className={`text-xs px-3 py-1.5 rounded-full border transition-colors ${selected ? 'bg-blue-700 text-white border-blue-700' : 'border-gray-200 text-gray-600 hover:border-blue-300'}`}
                >
                  {s.name}{!s.active && <span className="opacity-70"> (مطفية)</span>}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function Row({ item, primary, extra, onPrimary, onExtra }: { item: PickerItem; primary: boolean; extra: boolean; onPrimary: () => void; onExtra: () => void }) {
  const tag = item.type ? TYPE_TAG[item.type] : '';
  return (
    <li className={`flex items-center justify-between gap-3 px-3 py-2 ${primary ? 'bg-emerald-50/60' : extra ? 'bg-blue-50/40' : ''}`} data-testid={`place-row-${item.id}`}>
      <div className="min-w-0">
        <div className="text-sm font-semibold text-gray-800 truncate">
          {item.name}
          {tag && <span className="ms-1.5 text-[10px] font-semibold rounded bg-gray-100 text-gray-600 px-1.5 py-0.5 align-middle">{tag}</span>}
        </div>
        {item.parents.length > 0 && <div className="text-[11px] text-gray-400 truncate">داخل {item.parents.join(' ‹ ')}</div>}
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={onPrimary}
          aria-pressed={primary}
          data-testid={`place-primary-${item.id}`}
          title="تصنيف أساسي: مكان الكتاب الأصلي (واحد بس)"
          className={`inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-full border transition-colors ${primary ? 'bg-emerald-600 text-white border-emerald-600' : 'border-gray-200 text-gray-500 hover:border-emerald-400 hover:text-emerald-700'}`}
        >
          <Star size={12} className={primary ? 'fill-current' : ''} /> أساسي
        </button>
        <button
          type="button"
          onClick={onExtra}
          disabled={primary}
          aria-pressed={extra}
          data-testid={`place-extra-${item.id}`}
          title="تصنيف إضافي: الكتاب بيظهر فيه كمان"
          className={`text-xs px-2.5 py-1 rounded-full border transition-colors disabled:opacity-30 disabled:cursor-not-allowed ${extra ? 'bg-blue-700 text-white border-blue-700' : 'border-gray-200 text-gray-500 hover:border-blue-300'}`}
        >
          إضافي
        </button>
      </div>
    </li>
  );
}

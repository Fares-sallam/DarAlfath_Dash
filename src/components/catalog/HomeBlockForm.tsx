import { useState } from 'react';
import { Loader2, Search, X } from 'lucide-react';
import LinkPicker from '@/components/promo/LinkPicker';
import { ImageSlot } from '@/components/promo/PromoCardsSection';
import { useBookTitles } from '@/hooks/useHomeShelves';
import { useBookSearch, uploadHomeBlockImage } from '@/hooks/usePromoCards';
import { useCountries } from '@/hooks/useSettings';
import { useDiscountOffers } from '@/hooks/useDiscountOffers';
import { offerHeadline, offerStatus, OFFER_STATUS_LABELS } from '@/lib/discountOffers';
import { fieldsFor, type BlockDraft } from '@/lib/homeBlockDraft';
import {
  BACKGROUND_LABELS, BOOK_SHELF_KIND, CUSTOM_META, DIVIDER_LABELS, FILTER_SHELF_KIND, FILTER_SOURCES, LAYOUT_LABELS, MAX_LINK_LABEL, MAX_PICKED_BOOKS,
  BANNER_DEFAULT_BUTTON, BANNER_SOURCES, LIBRARY_TILE_KIND, MAX_BANNER_BUTTON, MAX_BANNER_OFFERS, MAX_BANNER_SUBTITLE, MAX_BANNER_TITLE, OFFERS_BANNER_DEFAULT_LIMIT, OFFERS_BANNER_DEFAULT_SUBTITLE, OFFERS_BANNER_DEFAULT_TITLE, OFFERS_BANNER_KIND, OFFERS_PAGE, MAX_TILE_SUBTITLE, MAX_TILE_TITLE, PROMO_KIND, PROMO_TONES, TILE_ALIGNS, TILE_COLORS, TILE_DEFAULT_SUBTITLE, TILE_DEFAULT_TITLE, TILE_FONTS,
  TILE_ICONS, TILE_ICON_SIDES, TILE_SHAPES, TILE_SIZES, TILE_WEIGHTS, DEFAULT_TILE, blockDefaults, isTileColor, lookFieldsFor, tileContrast,
  type TileAlign, type TileFont, type TileIconKind, type TileIconSide, type TileShape, type TileSettings, type TileSize, type TileWeight,
  type BannerSource, type OffersBannerSettings, type BlockBackground, type BlockLook, type Devices, type DividerMode, type FilterSource, type HomeChannel, type PromoTone, type ShelfLayout,
  BANNER_LAYOUTS, BANNER_SIZES, BANNER_SPEEDS, bannerColorsFromTone, type BannerLayout, type BannerLook, type BannerPalette, type BannerSize, type BannerSpeed,
} from '@/lib/homeBlocks';
import { reorderRelative, stepInList } from '@/lib/dragSort';
import { SHELF_KIND } from '@/lib/homeShelves';
import { Grip, gripButtonClass, useDragRows } from './useDragRows';

const DEVICE_LABELS: Record<Devices, string> = { all: 'كل الأجهزة', mobile: 'الموبايل بس', desktop: 'الكمبيوتر بس' };

export interface NodeChoice { id: string; label: string }

interface Props {
  channel: HomeChannel;
  draft: BlockDraft;
  onChange: (next: BlockDraft) => void;
  /** the nodes a category shelf (or a rule shelf's scope) can be made from */
  nodes: NodeChoice[];
  problem: string;
  saving: boolean;
  onSubmit: () => void;
  onCancel: () => void;
}

const heading = (draft: BlockDraft) => {
  if (draft.std) return null;
  if (draft.kind === SHELF_KIND) return 'رف تصنيف';
  if (draft.kind === BOOK_SHELF_KIND || draft.kind === FILTER_SHELF_KIND || draft.kind === PROMO_KIND || draft.kind === LIBRARY_TILE_KIND || draft.kind === OFFERS_BANNER_KIND) return CUSTOM_META[draft.kind].label;
  return null;
};

/**
 * The form for one block of the home page, whatever its kind: the words, what is inside (a node, picked books, a rule or a
 * promo's picture / link / button), and when and where it shows (dates; countries and devices on the website).
 */
export default function HomeBlockForm({ channel, draft, onChange, nodes, problem, saving, onSubmit, onCancel }: Props) {
  const isNew = draft.key === null;
  const fields = fieldsFor(draft, channel);
  const set = (patch: Partial<BlockDraft>) => onChange({ ...draft, ...patch });
  const defaults = draft.std ? blockDefaults(draft.std, channel) : null;
  const scopeName = nodes.find((n) => n.id === draft.nodeId)?.label.split(': ').slice(1).join(': ');
  const titleHint = defaults?.title
    ?? (draft.kind === BOOK_SHELF_KIND ? 'كتب مختارة'
      : draft.kind === FILTER_SHELF_KIND ? FILTER_SOURCES[draft.source].title
        : draft.kind === PROMO_KIND ? 'العنوان' : draft.kind === LIBRARY_TILE_KIND ? TILE_DEFAULT_TITLE : draft.kind === OFFERS_BANNER_KIND ? OFFERS_BANNER_DEFAULT_TITLE : scopeName ?? 'لو فاضي بنكتب اسم التصنيف');
  const isBanner = draft.kind === OFFERS_BANNER_KIND;
  const limitLabel = defaults?.limitLabel ?? (isBanner ? 'عدد العروض' : 'عدد الكتب');
  const limitHint = defaults?.limit != null ? String(defaults.limit) : draft.kind === FILTER_SHELF_KIND ? '12' : isBanner ? String(OFFERS_BANNER_DEFAULT_LIMIT) : 'الكل';
  const isPromo = draft.kind === PROMO_KIND;
  const isTile = draft.kind === LIBRARY_TILE_KIND;

  return (
    <div className="p-5 bg-gray-50 border-b border-gray-100 space-y-4" data-testid="shelf-form">
      {heading(draft) && <p className="text-sm font-bold text-gray-700" data-testid="form-kind">{isNew ? 'إضافة ' : 'تعديل '}{heading(draft)}</p>}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {draft.kind === SHELF_KIND && isNew && (
          <label className="block md:col-span-3">
            <span className="block text-sm font-semibold text-gray-700 mb-1.5">التصنيف / السلسلة</span>
            <select value={draft.nodeId} onChange={(e) => set({ nodeId: e.target.value })} className="input-field" data-testid="shelf-node">
              <option value="">— اختار —</option>
              {nodes.map((n) => <option key={n.id} value={n.id}>{n.label}</option>)}
            </select>
          </label>
        )}

        {draft.kind === FILTER_SHELF_KIND && (
          <>
            <label className="block">
              <span className="block text-sm font-semibold text-gray-700 mb-1.5">القاعدة</span>
              <select value={draft.source} onChange={(e) => set({ source: e.target.value as FilterSource })} className="input-field" data-testid="filter-source">
                {(Object.keys(FILTER_SOURCES) as FilterSource[]).map((k) => <option key={k} value={k}>{FILTER_SOURCES[k].label}</option>)}
              </select>
            </label>
            <label className="block md:col-span-2">
              <span className="block text-sm font-semibold text-gray-700 mb-1.5">من أنهي جزء؟</span>
              <select value={draft.nodeId} onChange={(e) => set({ nodeId: e.target.value })} className="input-field" data-testid="filter-node">
                <option value="">المتجر كله</option>
                {nodes.map((n) => <option key={n.id} value={n.id}>{n.label}</option>)}
              </select>
            </label>
          </>
        )}

        {fields.includes('title') && (
          <label className={`block ${fields.includes('subtitle') && !isPromo ? '' : 'md:col-span-2'}`}>
            <span className="block text-sm font-semibold text-gray-700 mb-1.5">{isPromo ? 'العنوان' : 'العنوان (اختياري)'}</span>
            <input value={draft.title} onChange={(e) => set({ title: e.target.value })} className="input-field" maxLength={isPromo ? 120 : isTile ? MAX_TILE_TITLE : isBanner ? MAX_BANNER_TITLE : 80} placeholder={titleHint} data-testid="shelf-title" />
          </label>
        )}
        {fields.includes('subtitle') && !isPromo && (
          <label className="block">
            <span className="block text-sm font-semibold text-gray-700 mb-1.5">السطر تحت العنوان (اختياري)</span>
            <input value={draft.subtitle} onChange={(e) => set({ subtitle: e.target.value })} className="input-field" maxLength={isTile ? MAX_TILE_SUBTITLE : isBanner ? MAX_BANNER_SUBTITLE : 120}
              placeholder={defaults?.subtitle ?? (draft.kind === FILTER_SHELF_KIND ? FILTER_SOURCES[draft.source].subtitle : isTile ? TILE_DEFAULT_SUBTITLE : isBanner ? OFFERS_BANNER_DEFAULT_SUBTITLE : 'لو فاضي بنكتب سطر جاهز')} data-testid="shelf-subtitle" />
          </label>
        )}
        {fields.includes('limit') && (
          <label className="block">
            <span className="block text-sm font-semibold text-gray-700 mb-1.5">{limitLabel} (اختياري)</span>
            <input value={draft.limit} onChange={(e) => set({ limit: e.target.value })} inputMode="numeric" className="input-field" placeholder={limitHint} data-testid="shelf-limit" />
          </label>
        )}
        {isPromo && (
          <label className="block md:col-span-3">
            <span className="block text-sm font-semibold text-gray-700 mb-1.5">النص (اختياري)</span>
            <textarea value={draft.subtitle} onChange={(e) => set({ subtitle: e.target.value })} className="input-field min-h-[72px]" maxLength={400} data-testid="shelf-subtitle" />
          </label>
        )}
      </div>

      {draft.kind === BOOK_SHELF_KIND && <BookPicker ids={draft.productIds} onChange={(productIds) => set({ productIds })} />}

      {isPromo && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3" data-testid="promo-fields">
          <div data-testid="promo-image">
            <ImageSlot label="الصورة (اختيارية)" value={draft.imageUrl} onChange={(imageUrl) => set({ imageUrl })} upload={uploadHomeBlockImage} />
          </div>
          <div className="md:col-span-2 space-y-3">
            <div>
              <span className="block text-sm font-semibold text-gray-700 mb-1.5">الزر يفتح إيه؟ (اختياري)</span>
              <LinkPicker value={draft.linkUrl} onChange={(linkUrl) => set({ linkUrl })} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="block text-sm font-semibold text-gray-700 mb-1.5">كلمة الزر</span>
                <input value={draft.buttonLabel} onChange={(e) => set({ buttonLabel: e.target.value })} maxLength={40} className="input-field" placeholder="تصفح الآن" data-testid="promo-button" />
              </label>
              <label className="block">
                <span className="block text-sm font-semibold text-gray-700 mb-1.5">اللون</span>
                <select value={draft.tone} onChange={(e) => set({ tone: e.target.value as PromoTone })} className="input-field" data-testid="promo-tone">
                  {(Object.keys(PROMO_TONES) as PromoTone[]).map((t) => <option key={t} value={t}>{PROMO_TONES[t]}</option>)}
                </select>
              </label>
            </div>
            <p className="text-xs text-gray-400">الرابط صفحة جوه التطبيق، والموقع بيفتح الصفحة المقابلة ليها. لو مفيش مقابل، الزر مش بيظهر في الموقع.</p>
          </div>
        </div>
      )}

      {isTile && <TileFields tile={draft.tile} onChange={(tile) => set({ tile })} />}

      {isBanner && <OffersBannerFields banner={draft.banner} devices={draft.devices} onChange={(banner) => set({ banner })} />}

      <LookFields channel={channel} draft={draft} onChange={(look) => set({ look })} />

      <WindowFields channel={channel} draft={draft} onChange={set} />

      {problem && <p className="text-sm text-red-600" data-testid="shelf-problem">{problem}</p>}
      <div className="flex items-center gap-2">
        <button type="button" onClick={onSubmit} disabled={saving} className="btn-primary flex items-center gap-1.5 disabled:opacity-50" data-testid="shelf-save">
          {saving && <Loader2 size={14} className="animate-spin" />} {isNew ? 'إضافة' : 'حفظ'}
        </button>
        <button type="button" onClick={onCancel} className="btn-secondary">إلغاء</button>
      </div>
    </div>
  );
}

/**
 * The offers banner's own settings: which offers (all that are on, or the ones picked and put in order), what each card shows (the
 * countdown, the number of books), the button's words, the colour and the link to the page of every offer. How many cards is the
 * block's «عدد العروض» above.
 */
function OffersBannerFields({ banner, devices, onChange }: { banner: OffersBannerSettings; devices: Devices; onChange: (next: OffersBannerSettings) => void }) {
  const { data: offers = [], error } = useDiscountOffers();
  const set = (patch: Partial<OffersBannerSettings>) => onChange({ ...banner, ...patch });
  const now = new Date();
  const picked = banner.offerIds;
  const toggle = (id: string) => set({ offerIds: picked.includes(id) ? picked.filter((x) => x !== id) : picked.length >= MAX_BANNER_OFFERS ? picked : [...picked, id] });
  const move = (id: string, dir: -1 | 1) => { const next = stepInList(picked, id, dir); if (next) set({ offerIds: next }); };
  const byId = new Map(offers.map((o) => [o.id, o]));
  return (
    <fieldset className="rounded-xl border border-gray-200 bg-white p-4 space-y-4" data-testid="banner-fields">
      <legend className="px-2 text-sm font-bold text-gray-700">إعدادات البانر</legend>

      {/* a phone can have its own shape, but only when the block shows on both (a block for one kind of device has just the one look) */}
      <BannerLookPicker
        title={devices === 'all' && banner.phone ? 'الشكل على الكمبيوتر' : 'الشكل'}
        look={banner}
        onChange={(look) => set(look)}
        prefix="banner"
      />
      {devices === 'all' ? (
        <div className="rounded-xl border border-gray-100 p-3 space-y-3" data-testid="banner-phone">
          <label className="flex items-center gap-2 text-sm font-semibold text-gray-700 cursor-pointer">
            <input
              type="checkbox"
              className="accent-blue-600"
              checked={banner.phone !== null}
              onChange={(e) => set({ phone: e.target.checked ? { layout: 'ticker', size: 'sm', speed: 'normal' } : null })}
              data-testid="banner-phone-toggle"
            />
            شكل مختلف على الموبايل
          </label>
          {banner.phone ? (
            <BannerLookPicker title="الشكل على الموبايل" look={banner.phone} onChange={(look) => set({ phone: look })} prefix="banner-phone" />
          ) : (
            <p className="text-xs text-gray-400">من غير الاختيار ده، نفس الشكل بيظهر على الموبايل والكمبيوتر.</p>
          )}
        </div>
      ) : (
        <p className="text-xs text-gray-400" data-testid="banner-device-note">
          البانر ده ظاهر على {devices === 'mobile' ? 'الموبايل' : 'الكمبيوتر'} بس. اختار «الكل» في «الجهاز» تحت لو عايز شكل للموبايل وشكل للكمبيوتر.
        </p>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <label className="block md:col-span-2">
          <span className="block text-sm font-semibold text-gray-700 mb-1.5">يعرض إيه؟</span>
          <select value={banner.source} onChange={(e) => set({ source: e.target.value as BannerSource })} className="input-field" data-testid="banner-source">
            {(Object.keys(BANNER_SOURCES) as BannerSource[]).map((k) => <option key={k} value={k}>{BANNER_SOURCES[k]}</option>)}
          </select>
          <span className="block text-xs text-gray-400 mt-1">
            {banner.source === 'all' ? 'أي عرض يبدأ بيظهر لوحده، واللي ينتهي بيختفي لوحده. لو مفيش عروض البانر كله بيختفي.' : 'بيظهر من اللي اخترته بس، وبالترتيب اللي حددته، لحد ما العرض نفسه يكون شغّال.'}
          </span>
        </label>
        <label className="block">
          <span className="block text-sm font-semibold text-gray-700 mb-1.5">اللون</span>
          <select value={banner.tone} onChange={(e) => set({ tone: e.target.value as PromoTone })} className="input-field" data-testid="banner-tone">
            {(Object.keys(PROMO_TONES) as PromoTone[]).map((t) => <option key={t} value={t}>{PROMO_TONES[t]}</option>)}
          </select>
        </label>
      </div>

      {/* the colours: a preset above, or the owner's own for the light mode and the dark mode (or one set for both) */}
      <div className="rounded-xl border border-gray-100 p-3 space-y-3" data-testid="banner-colors">
        <label className="flex items-center gap-2 text-sm font-semibold text-gray-700 cursor-pointer">
          <input
            type="checkbox"
            className="accent-blue-600"
            checked={banner.colors !== null}
            onChange={(e) => set({ colors: e.target.checked ? bannerColorsFromTone(banner.tone) : null })}
            data-testid="banner-custom-colors"
          />
          حدّد ألواني بنفسي (الوضع الفاتح والوضع الداكن)
        </label>
        {banner.colors ? (
          <>
            <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
              <input
                type="checkbox"
                className="accent-blue-600"
                checked={banner.colors.same}
                onChange={(e) => set({ colors: { ...banner.colors!, same: e.target.checked } })}
                data-testid="banner-colors-same"
              />
              نفس الألوان للوضعين
            </label>
            <PaletteEditor
              title={banner.colors.same ? 'ألوان البانر (الفاتح والداكن)' : 'ألوان الوضع الفاتح'}
              prefix="banner-light"
              palette={banner.colors.light}
              onChange={(light) => set({ colors: { ...banner.colors!, light } })}
            />
            {!banner.colors.same && (
              <PaletteEditor title="ألوان الوضع الداكن" prefix="banner-dark" palette={banner.colors.dark} onChange={(dark) => set({ colors: { ...banner.colors!, dark } })} />
            )}
            <p className="text-xs text-gray-400">شوف الشكل في المعاينة بالوضع الفاتح والداكن (الزرار فوق المعاينة).</p>
          </>
        ) : (
          <p className="text-xs text-gray-400">من غير الاختيار ده، «اللون» اللي فوق بيحدد لون جاهز للوضعين. اختار هنا لو عايز تتحكم في كل لون.</p>
        )}
      </div>

      {banner.source === 'picked' && (
        <div className="rounded-xl border border-gray-100 p-3 space-y-2" data-testid="banner-picker">
          <div className="flex items-center justify-between text-xs text-gray-500">
            <span className="font-semibold text-gray-700">العروض</span>
            <span>{picked.length} من {MAX_BANNER_OFFERS}</span>
          </div>
          {error && <p className="text-xs text-amber-700 bg-amber-50 rounded-lg px-3 py-2" data-testid="banner-offers-error">مش قادر أقرا العروض دلوقتي (ممكن جداولها لسه ما اتفعّلتش).</p>}
          {!error && offers.length === 0 && <p className="text-sm text-gray-400" data-testid="banner-offers-empty">لسه مفيش عروض. اعملها من «إدارة الكوبونات والخصم».</p>}
          <ul className="divide-y divide-gray-50 rounded-lg border border-gray-100 max-h-56 overflow-auto">
            {offers.map((o) => {
              const on = picked.includes(o.id);
              const st = offerStatus(o, now);
              return (
                <li key={o.id} className="flex items-center gap-3 px-3 py-2 text-sm" data-testid="banner-offer-row">
                  <input type="checkbox" className="accent-blue-600" checked={on} onChange={() => toggle(o.id)} aria-label={`اختيار ${o.name}`} data-testid={`banner-offer-${o.id}`} />
                  <span className="flex-1 min-w-0 truncate"><b className="text-gray-800">{o.name}</b> <span className="text-xs text-gray-400">· {offerHeadline(o)}</span></span>
                  <span className={`text-[11px] rounded-full px-2 py-0.5 ${st === 'running' ? 'bg-green-50 text-green-700' : 'bg-gray-100 text-gray-500'}`}>{OFFER_STATUS_LABELS[st]}</span>
                </li>
              );
            })}
          </ul>
          {picked.length > 0 && (
            <ol className="divide-y divide-gray-50 rounded-lg border border-gray-100" data-testid="banner-chosen">
              {picked.map((id, i) => {
                const o = byId.get(id);
                return (
                  <li key={id} className="flex items-center gap-2 px-3 py-2 text-sm" data-testid="banner-chosen-row">
                    <span className="w-5 text-xs text-gray-400 text-center">{i + 1}</span>
                    <span className={`flex-1 min-w-0 truncate ${o ? 'text-gray-800' : 'text-gray-400'}`}>{o?.name ?? 'عرض اتحذف'}</span>
                    <button type="button" onClick={() => move(id, -1)} disabled={i === 0} className="px-2 py-0.5 rounded-lg hover:bg-gray-100 disabled:opacity-30" aria-label="لفوق" data-testid={`banner-up-${id}`}>↑</button>
                    <button type="button" onClick={() => move(id, 1)} disabled={i === picked.length - 1} className="px-2 py-0.5 rounded-lg hover:bg-gray-100 disabled:opacity-30" aria-label="لتحت" data-testid={`banner-down-${id}`}>↓</button>
                    <button type="button" onClick={() => toggle(id)} className="p-1 rounded-lg hover:bg-red-100 text-red-500" aria-label={`شيل ${o?.name ?? 'العرض'}`}><X size={14} /></button>
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <label className="flex items-center gap-2 text-sm text-gray-700 rounded-lg border border-gray-200 px-3 py-2 cursor-pointer">
          <input type="checkbox" className="accent-blue-600" checked={banner.countdown} onChange={(e) => set({ countdown: e.target.checked })} data-testid="banner-countdown" />
          يعرض كام فاضل على العرض
        </label>
        <label className="flex items-center gap-2 text-sm text-gray-700 rounded-lg border border-gray-200 px-3 py-2 cursor-pointer">
          <input type="checkbox" className="accent-blue-600" checked={banner.booksCount} onChange={(e) => set({ booksCount: e.target.checked })} data-testid="banner-books-count" />
          يعرض عدد الكتب
        </label>
        <label className="flex items-center gap-2 text-sm text-gray-700 rounded-lg border border-gray-200 px-3 py-2 cursor-pointer">
          <input type="checkbox" className="accent-blue-600" checked={banner.showAllLink} onChange={(e) => set({ showAllLink: e.target.checked })} data-testid="banner-all-link" />
          رابط «كل العروض» جنب العنوان
        </label>
      </div>

      <label className="block md:w-1/3">
        <span className="block text-sm font-semibold text-gray-700 mb-1.5">كلمة الزر</span>
        <input value={banner.buttonLabel ?? ''} onChange={(e) => set({ buttonLabel: e.target.value || null })} maxLength={MAX_BANNER_BUTTON} className="input-field" placeholder={BANNER_DEFAULT_BUTTON} data-testid="banner-button" />
      </label>
      <p className="text-xs text-gray-400">كل كارت بيفتح صفحة العروض ({OFFERS_PAGE}) على العرض ده. عدد الكروت من «عدد العروض» فوق (لحد {MAX_BANNER_OFFERS}).</p>
    </fieldset>
  );
}

/** The four colours of the banner in one mode: the background, the words, the highlight (badge, time left, indicators) and the button. */
function PaletteEditor({ title, prefix, palette, onChange }: { title: string; prefix: string; palette: BannerPalette; onChange: (next: BannerPalette) => void }) {
  const set = (patch: Partial<BannerPalette>) => onChange({ ...palette, ...patch });
  const contrast = tileContrast(palette.fg, palette.bg);
  return (
    <div className="space-y-3 border-t border-gray-100 pt-3" data-testid={`${prefix}-palette`}>
      <h4 className="text-sm font-bold text-gray-700">{title}</h4>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <ColorChoice label="الخلفية" value={palette.bg} onChange={(v) => set({ bg: v ?? palette.bg })} testId={`${prefix}-bg`} />
        <ColorChoice label="الكلام" value={palette.fg} onChange={(v) => set({ fg: v ?? palette.fg })} testId={`${prefix}-fg`} />
        <ColorChoice label="لون التمييز (الشارة والوقت المتبقي)" value={palette.accent} onChange={(v) => set({ accent: v ?? palette.accent })} testId={`${prefix}-accent`} />
        <ColorChoice label="لون الزر" value={palette.button} onChange={(v) => set({ button: v ?? palette.button })} testId={`${prefix}-button`} />
      </div>
      {contrast !== null && contrast < 3 && (
        <p className="text-xs text-amber-700 bg-amber-50 rounded-xl px-3 py-2" data-testid={`${prefix}-contrast`}>
          الكلام هيبان بالعافية على الخلفية دي (التباين {contrast} من 21). جرّب لون أغمق أو أفتح.
        </p>
      )}
    </div>
  );
}

/** The shape, the size and the speed of the banner (one set for the computer, and a second one for phones when the owner wants it). */
function BannerLookPicker({ title, look, onChange, prefix }: { title: string; look: BannerLook; onChange: (next: BannerLook) => void; prefix: string }) {
  const set = (patch: Partial<BannerLook>) => onChange({ layout: look.layout, size: look.size, speed: look.speed, ...patch });
  return (
    <div className="space-y-3" data-testid={`${prefix}-look`}>
      <div data-testid={`${prefix}-layout`}>
        <span className="block text-sm font-semibold text-gray-700 mb-1.5">{title}</span>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2" role="group" aria-label={title}>
          {(Object.keys(BANNER_LAYOUTS) as BannerLayout[]).map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={look.layout === k}
              data-value={k}
              onClick={() => set({ layout: k })}
              className={`text-start rounded-xl border px-3 py-2 transition-colors ${look.layout === k ? 'border-blue-500 bg-blue-50' : 'border-gray-200 bg-white hover:bg-gray-50'}`}
            >
              <span className={`block text-sm ${look.layout === k ? 'font-bold text-blue-700' : 'font-semibold text-gray-700'}`}>{BANNER_LAYOUTS[k].label}</span>
              <span className="block text-xs text-gray-400 mt-0.5">{BANNER_LAYOUTS[k].hint}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Choice<BannerSize> label="الحجم" value={look.size} options={BANNER_SIZES} onChange={(size) => set({ size })} testId={`${prefix}-size`} />
        {look.layout !== 'cards' && (
          <Choice<BannerSpeed> label={look.layout === 'ticker' ? 'سرعة الحركة' : 'كل قد إيه يتغيّر العرض'} value={look.speed} options={BANNER_SPEEDS} onChange={(speed) => set({ speed })} testId={`${prefix}-speed`} />
        )}
      </div>
      {(look.layout === 'ticker' || look.layout === 'bar') && (
        <p className="text-xs text-gray-400" data-testid={`${prefix}-slim-note`}>الشريط الصغير بيعرض اسم العرض وخصمه والوقت المتبقي، والعرض كله رابط لصفحة العروض (من غير زرار ولا عدد كتب).</p>
      )}
    </div>
  );
}

/** When it shows (dates), and on the website where (countries) and on what (phones or computers). */
function WindowFields({ channel, draft, onChange }: { channel: HomeChannel; draft: BlockDraft; onChange: (patch: Partial<BlockDraft>) => void }) {
  const { data: countries = [] } = useCountries();
  const toggle = (code: string) =>
    onChange({ countries: draft.countries.includes(code) ? draft.countries.filter((c) => c !== code) : [...draft.countries, code] });
  return (
    <fieldset className="rounded-xl border border-gray-200 bg-white p-4 space-y-3" data-testid="block-window">
      <legend className="px-2 text-sm font-bold text-gray-700">متى وفين يظهر</legend>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <label className="block">
          <span className="block text-xs font-semibold text-gray-600 mb-1">يبدأ من (اختياري)</span>
          <input type="datetime-local" value={draft.startsAt} onChange={(e) => onChange({ startsAt: e.target.value })} className="input-field" data-testid="block-starts" />
        </label>
        <label className="block">
          <span className="block text-xs font-semibold text-gray-600 mb-1">ينتهي في (اختياري)</span>
          <input type="datetime-local" value={draft.endsAt} onChange={(e) => onChange({ endsAt: e.target.value })} className="input-field" data-testid="block-ends" />
        </label>
      </div>
      {channel === 'web' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <span className="block text-xs font-semibold text-gray-600 mb-1">الدول (سيبها فاضية = كل الدول)</span>
            <div className="flex flex-wrap gap-2" data-testid="block-countries">
              {countries.map((c) => (
                <label key={c.id} className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-sm cursor-pointer ${draft.countries.includes(c.code.toUpperCase()) ? 'border-blue-500 bg-blue-50 text-blue-700' : 'border-gray-200 text-gray-600'}`}>
                  <input type="checkbox" className="accent-blue-600" checked={draft.countries.includes(c.code.toUpperCase())} onChange={() => toggle(c.code.toUpperCase())} data-testid={`block-country-${c.code.toUpperCase()}`} />
                  {c.name}
                </label>
              ))}
            </div>
          </div>
          <label className="block">
            <span className="block text-xs font-semibold text-gray-600 mb-1">الجهاز</span>
            <select value={draft.devices} onChange={(e) => onChange({ devices: e.target.value as Devices })} className="input-field" data-testid="block-devices">
              {(Object.keys(DEVICE_LABELS) as Devices[]).map((d) => <option key={d} value={d}>{DEVICE_LABELS[d]}</option>)}
            </select>
          </label>
        </div>
      ) : (
        <p className="text-xs text-amber-700 bg-amber-50 rounded-xl px-3 py-2" data-testid="window-app-note">
          التطبيق متجر واحد وموبايل بس، فالتحكم هنا بالتاريخ. والتاريخ بيشتغل في نسخة التطبيق الجاية (النسخة الحالية بتتبع مفتاح الإظهار بس).
        </p>
      )}
    </fieldset>
  );
}

/** Choose books by name and put them in the order they should show. */
function BookPicker({ ids, onChange }: { ids: string[]; onChange: (ids: string[]) => void }) {
  const [words, setWords] = useState('');
  const { data: found = [], isFetching } = useBookSearch(words);
  const { data: titles } = useBookTitles(ids);
  const full = ids.length >= MAX_PICKED_BOOKS;
  const add = (id: string) => { if (!ids.includes(id) && !full) onChange([...ids, id]); setWords(''); };
  const move = (next: string[] | null) => { if (next) onChange(next); };
  const dnd = useDragRows({ onDrop: (dragId, targetId, zone) => move(reorderRelative(ids, dragId, targetId, zone === 'after' ? 'after' : 'before')) });

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4 space-y-3" data-testid="book-picker">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-bold text-gray-700">الكتب</span>
        <span className="text-xs text-gray-400">{ids.length} من {MAX_PICKED_BOOKS}</span>
      </div>
      <div className="relative">
        <Search size={14} className="absolute top-3 right-3 text-gray-400" />
        <input value={words} onChange={(e) => setWords(e.target.value)} placeholder={full ? 'وصلت للحد الأقصى' : 'ابحث باسم الكتاب لإضافته…'} disabled={full}
          className="input-field pr-8" aria-label="ابحث عن كتاب" data-testid="picker-search" />
      </div>
      {words.trim().length >= 2 && (
        <ul className="rounded-xl border border-gray-200 divide-y divide-gray-50 max-h-44 overflow-auto text-sm" data-testid="picker-results">
          {isFetching && <li className="px-3 py-2 text-gray-400 flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> جارٍ البحث…</li>}
          {!isFetching && found.length === 0 && <li className="px-3 py-2 text-gray-400">مفيش كتاب بالاسم ده.</li>}
          {found.map((b) => (
            <li key={b.id}>
              <button type="button" disabled={ids.includes(b.id)} onClick={() => add(b.id)} className="w-full text-right px-3 py-2 hover:bg-blue-50 disabled:opacity-40" data-testid={`picker-add-${b.id}`}>
                <span className="font-semibold text-gray-800">{b.title}</span>
                {b.author && <span className="text-xs text-gray-400"> — {b.author}</span>}
                {ids.includes(b.id) && <span className="text-xs text-emerald-600"> (مضاف)</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {ids.length === 0 ? (
        <p className="text-sm text-gray-400" data-testid="picker-empty">لسه ما اخترتش كتب.</p>
      ) : (
        <ol className="divide-y divide-gray-50 rounded-xl border border-gray-100" data-testid="picker-chosen">
          {ids.map((id, i) => {
            const info = titles?.get(id);
            const name = info?.title ?? (titles ? 'كتاب اتحذف' : '…');
            return (
              <li key={id} className={`flex items-center gap-3 px-3 py-2 ${dnd.rowClass(id)}`} data-testid="picker-row" {...dnd.rowProps(id)}>
                <button type="button" className={gripButtonClass} {...dnd.handleProps(id, name, (dir) => move(stepInList(ids, id, dir)))}><Grip /></button>
                <span className="w-5 text-xs text-gray-400 text-center">{i + 1}</span>
                <span className={`flex-1 min-w-0 truncate text-sm ${info ? 'text-gray-800' : 'text-gray-400'}`}>{name}{info?.author && <span className="text-xs text-gray-400"> — {info.author}</span>}</span>
                <button type="button" onClick={() => onChange(ids.filter((x) => x !== id))} className="p-1 rounded-lg hover:bg-red-100 text-red-500" aria-label={`شيل ${name}`} data-testid={`picker-remove-${id}`}><X size={14} /></button>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

/** How the block looks: the layout of a shelf, the band behind it, the divider above it and the words / destination of its link. */
function LookFields({ channel, draft, onChange }: { channel: HomeChannel; draft: BlockDraft; onChange: (look: BlockLook) => void }) {
  const fields = lookFieldsFor({ std: draft.std, kind: draft.kind }, channel);
  if (fields.length === 0) return null;
  const look = draft.look;
  const set = (patch: Partial<BlockLook>) => onChange({ ...look, ...patch });
  const hasLink = fields.includes('link') || fields.includes('linkText');
  return (
    <fieldset className="rounded-xl border border-gray-200 bg-white p-4 space-y-3" data-testid="block-look">
      <legend className="px-2 text-sm font-bold text-gray-700">الشكل</legend>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {fields.includes('layout') && (
          <label className="block">
            <span className="block text-xs font-semibold text-gray-600 mb-1">طريقة عرض الكتب</span>
            <select value={look.layout} onChange={(e) => set({ layout: e.target.value as ShelfLayout })} className="input-field" data-testid="look-layout">
              {(Object.keys(LAYOUT_LABELS) as ShelfLayout[]).map((k) => <option key={k} value={k}>{LAYOUT_LABELS[k]}</option>)}
            </select>
          </label>
        )}
        {fields.includes('background') && (
          <label className="block">
            <span className="block text-xs font-semibold text-gray-600 mb-1">الخلفية</span>
            <select value={look.background} onChange={(e) => set({ background: e.target.value as BlockBackground })} className="input-field" data-testid="look-background">
              {(Object.keys(BACKGROUND_LABELS) as BlockBackground[]).map((k) => <option key={k} value={k}>{BACKGROUND_LABELS[k]}</option>)}
            </select>
          </label>
        )}
        {fields.includes('divider') && (
          <label className="block">
            <span className="block text-xs font-semibold text-gray-600 mb-1">الزخرفة اللي فوقه</span>
            <select value={look.divider} onChange={(e) => set({ divider: e.target.value as DividerMode })} className="input-field" data-testid="look-divider">
              {(Object.keys(DIVIDER_LABELS) as DividerMode[]).map((k) => <option key={k} value={k}>{DIVIDER_LABELS[k]}</option>)}
            </select>
          </label>
        )}
      </div>
      {hasLink && (
        <div className="space-y-2" data-testid="look-link">
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-semibold text-gray-600">الرابط اللي جنب العنوان («عرض الكل»)</span>
            <label className="flex items-center gap-1.5 text-xs text-gray-600 cursor-pointer">
              <input type="checkbox" className="accent-blue-600" checked={look.linkHidden} onChange={(e) => set({ linkHidden: e.target.checked })} data-testid="look-link-hidden" />
              إخفاء الرابط
            </label>
          </div>
          {!look.linkHidden && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <label className="block">
                <span className="block text-xs font-semibold text-gray-600 mb-1">كلمة الرابط</span>
                <input value={look.linkLabel ?? ''} onChange={(e) => set({ linkLabel: e.target.value || null })} maxLength={MAX_LINK_LABEL} className="input-field" placeholder="عرض الكل" data-testid="look-link-label" />
              </label>
              {fields.includes('link') && (
                <div className="md:col-span-2" data-testid="look-link-destination">
                  <span className="block text-xs font-semibold text-gray-600 mb-1">بيفتح إيه؟ (سيبه فاضي = صفحة الرف نفسه)</span>
                  <LinkPicker value={look.linkUrl} onChange={(linkUrl) => set({ linkUrl })} />
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </fieldset>
  );
}


// ─── The e-library tile: shape, colours, font, alignment, icon and destination ──────────────────────────────────────

/** A row of buttons to pick one value (the chosen one is pressed). */
function Choice<T extends string>({ label, value, options, onChange, testId }: { label: string; value: T; options: Record<T, string>; onChange: (v: T) => void; testId: string }) {
  return (
    <div data-testid={testId}>
      <span className="block text-xs font-semibold text-gray-600 mb-1">{label}</span>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={label}>
        {(Object.keys(options) as T[]).map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={value === k}
            onClick={() => onChange(k)}
            data-value={k}
            className={`px-3 py-1.5 rounded-lg border text-sm transition-colors ${value === k ? 'border-blue-500 bg-blue-50 text-blue-700 font-bold' : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-50'}`}
          >
            {options[k]}
          </button>
        ))}
      </div>
    </div>
  );
}

/** A colour: the house colours as swatches, or any colour by its code (#rrggbb) or the colour picker. `none` adds «بدون». */
function ColorChoice({ label, value, onChange, none, testId }: { label: string; value: string | null; onChange: (v: string | null) => void; none?: boolean; testId: string }) {
  const custom = value !== null && !(value in TILE_COLORS);
  const [text, setText] = useState(custom ? value ?? '' : '');
  // a half-typed code is kept in the box; the tile only takes it once it is a whole colour
  const typed = (raw: string) => {
    setText(raw);
    const v = raw.trim().startsWith('#') ? raw.trim() : `#${raw.trim()}`;
    if (isTileColor(v) && v.length === 7) onChange(v.toLowerCase());
  };
  return (
    <div data-testid={testId}>
      <span className="block text-xs font-semibold text-gray-600 mb-1">{label}</span>
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={label}>
        {none && (
          <button type="button" aria-pressed={value === null} onClick={() => onChange(null)} data-value="none"
            className={`px-2.5 h-8 rounded-lg border text-xs ${value === null ? 'border-blue-500 bg-blue-50 text-blue-700 font-bold' : 'border-gray-200 bg-white text-gray-600'}`}>بدون</button>
        )}
        {Object.entries(TILE_COLORS).map(([key, c]) => (
          <button
            key={key}
            type="button"
            aria-pressed={value === key}
            aria-label={c.label}
            title={c.label}
            data-value={key}
            onClick={() => onChange(key)}
            className={`w-8 h-8 rounded-full border-2 ${value === key ? 'border-blue-600 ring-2 ring-blue-200' : 'border-gray-300'} ${c.hex ? '' : 'overflow-hidden'}`}
            style={c.hex ? { background: c.hex } : { background: 'linear-gradient(135deg, #ffffff 50%, #0b1b30 50%)' }}
          />
        ))}
        <label className="flex items-center gap-1.5 mr-2">
          <input
            type="color"
            aria-label={`${label}: اختار لون`}
            value={custom && value ? value : '#054180'}
            onChange={(e) => { setText(e.target.value); onChange(e.target.value.toLowerCase()); }}
            className="w-8 h-8 p-0 border border-gray-300 rounded-lg cursor-pointer bg-white"
          />
          <input
            value={text}
            onChange={(e) => typed(e.target.value)}
            placeholder="#054180"
            maxLength={7}
            dir="ltr"
            aria-label={`${label}: كود اللون`}
            className="input-field w-28 py-1 h-auto text-sm"
            data-testid={`${testId}-hex`}
          />
        </label>
      </div>
    </div>
  );
}

function TileFields({ tile, onChange }: { tile: TileSettings; onChange: (next: TileSettings) => void }) {
  const set = (patch: Partial<TileSettings>) => onChange({ ...tile, ...patch });
  const contrast = tileContrast(tile.fg, tile.bg);
  const hasIcon = tile.icon !== 'none';
  return (
    <fieldset className="rounded-xl border border-gray-200 bg-white p-4 space-y-4" data-testid="tile-fields">
      <legend className="px-2 text-sm font-bold text-gray-700">شكل المربع</legend>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Choice<TileShape> label="الشكل" value={tile.shape} options={TILE_SHAPES} onChange={(shape) => set({ shape })} testId="tile-shape" />
        <Choice<TileSize> label="الحجم" value={tile.size} options={TILE_SIZES} onChange={(size) => set({ size })} testId="tile-size" />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <ColorChoice label="لون الخلفية" value={tile.bg} onChange={(v) => set({ bg: v ?? DEFAULT_TILE.bg })} testId="tile-bg" />
        <ColorChoice label="لون الكلام والأيقونة" value={tile.fg} onChange={(v) => set({ fg: v ?? DEFAULT_TILE.fg })} testId="tile-fg" />
        <ColorChoice label="لون الإطار" value={tile.border} onChange={(v) => set({ border: v })} none testId="tile-border" />
      </div>
      {contrast !== null && contrast < 3 && (
        <p className="text-xs text-amber-700 bg-amber-50 rounded-xl px-3 py-2" data-testid="tile-contrast-warning">
          الكلام هيبان بالعافية على الخلفية دي (التباين {contrast} من 21). جرّب لون أغمق أو أفتح.
        </p>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Choice<TileFont> label="الخط (من هوية الدار)" value={tile.font} options={TILE_FONTS} onChange={(font) => set({ font })} testId="tile-font" />
        <Choice<TileWeight> label="سُمك الخط" value={tile.weight} options={TILE_WEIGHTS} onChange={(weight) => set({ weight })} testId="tile-weight" />
        <Choice<TileAlign> label="محاذاة الكلام" value={tile.align} options={TILE_ALIGNS} onChange={(align) => set({ align })} testId="tile-align" />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Choice<TileIconKind> label="الأيقونة" value={tile.icon} options={TILE_ICONS} onChange={(icon) => set({ icon })} testId="tile-icon" />
        {hasIcon && <Choice<TileIconSide> label="مكان الأيقونة" value={tile.iconSide} options={TILE_ICON_SIDES} onChange={(iconSide) => set({ iconSide })} testId="tile-icon-side" />}
      </div>
      {tile.icon === 'image' && (
        <div className="max-w-xs" data-testid="tile-icon-image">
          <ImageSlot label="صورة الأيقونة (لوجو أو أي صورة مربعة)" value={tile.iconImageUrl} onChange={(iconImageUrl) => set({ iconImageUrl })} upload={uploadHomeBlockImage} />
        </div>
      )}

      <div data-testid="tile-link">
        <span className="block text-xs font-semibold text-gray-600 mb-1">بيفتح إيه لما العميل يدوس عليه؟ (سيبه فاضي = كل الكتب الإلكترونية)</span>
        <LinkPicker value={tile.linkUrl} onChange={(linkUrl) => set({ linkUrl })} />
      </div>

      <button type="button" onClick={() => onChange({ ...DEFAULT_TILE })} className="text-xs font-semibold text-blue-600 hover:underline" data-testid="tile-reset">
        رجّع الشكل الأساسي
      </button>
    </fieldset>
  );
}

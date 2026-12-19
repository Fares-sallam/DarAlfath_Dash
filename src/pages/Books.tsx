import AuthorField from '@/components/books/AuthorField';
import BooksTabs from '@/components/books/BooksTabs';
import NamesManagerDialog from '@/components/books/NamesManagerDialog';
import PublisherField from '@/components/books/PublisherField';
import { useState, useRef, useEffect, useMemo } from 'react';
import { SALE_CHANNEL_LABELS, isSaleChannel, type SaleChannel } from '@/lib/saleChannel';
import { useSearchParams } from 'react-router-dom';
import Layout from '@/components/layout/Layout';
import ReportDownloadButton from '@/components/reports/ReportDownloadButton';
import BooksExportButton from '@/components/books/BooksExportButton';
import { BOOKS_REPORT_GROUPS, buildBooksReport } from '@/lib/reports/builders/books';
import BundleComposer from '@/components/features/BundleComposer';
import HideBookDialog from '@/components/features/HideBookDialog';
import BundlePriceShiftDialog from '@/components/features/BundlePriceShiftDialog';
import RemoveVariantDialog, { type RemoveVariantPrompt } from '@/components/features/RemoveVariantDialog';
import { iapProductIdError } from '@/lib/iap';
import { EBOOK_MESSAGES, checkEbookFile, megabytes } from '@/lib/ebookFile';
import {
  PdfCompressionError,
  compressPdf,
  describeProgress,
  type CompressionProgress,
} from '@/lib/pdfCompression';

import {
  BOOK_STAT_CARDS,
  applyStatCard,
  bookMatchesStatus,
  bookMatchesType,
  countForCard,
  typeFilterLabel,
  type BookStatCard,
} from '@/lib/bookFilters';
import {
  DIGITAL_BUNDLE_VARIANT_NAME,
  buildComponentOptions,
  bundleItemsByVariant,
  bundleKindOf,
  computeBundleSummary,
  copyItemsToVariantName,
  type BundleItemDraft,
  type BundleKind,
  type HideBookPlan,
} from '@/lib/bundles';
import {
  Search, Plus, Edit, Trash2, BookOpen, Copy, ToggleLeft, Users,
  ToggleRight, X, Upload, Tag, DollarSign, Package, ExternalLink,
  FileText, Loader2, AlertCircle, ImageIcon, Star,
  Filter, Globe2, Eye, Layers, Tablet
} from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { storefrontBookUrl } from '@/lib/storefront';
import {
  useProducts, useBookSeries,
  useUpsertProduct, useDeleteProduct, useToggleProductStatus, loadHideBookPlan, resolveCountryId,
  useProductImages, useDeleteProductImage, useSetPrimaryImage, useSetImageEdition,
  uploadCoverImage, uploadEbookFileWithProgress, uploadProductImage,
  getEbookSignedUrl,
  type Product, type UpsertProductInput,
} from '@/hooks/useBooks';
// Shared with Settings' "تصنيفات الكتب" tab — one query key so creating/
// editing/deleting a category there is reflected here without a reload.
import { useCategories } from '@/hooks/useSettings';
import { useCatalogNodes } from '@/hooks/useCatalog';
import { buildTree } from '@/lib/catalogTree';
import { bookInNode, indexNodes, linksFromProduct } from '@/lib/bookPlacement';
import { CHIP_STYLE, PlacementChips } from '@/components/catalog/PlacementChips';
import BookPlacementPicker from '@/components/books/BookPlacementPicker';
import { useCountry } from '@/contexts/CountryContext';
import { bookPricesLanded, loadBundlePricePlan, useApplyBundlePriceShifts, type BookPriceInput } from '@/hooks/useBundlePriceShift';
import { formatAmount, type BundleShiftRow } from '@/lib/bundlePriceShift';

interface VariantForm {
  _key: string;
  variant_name: string;
  variant_type: 'مادي' | 'رقمي';
  sku: string;
  /** Store product id (digital copies only). */
  iap_product_id: string;
  cost_price: string;
  base_price: string;
  sale_price: string;
  /** Where the discount applies: website, app, or both. */
  sale_channel: SaleChannel;
  stock: string;
  min_stock: string;
  weight_kg: string;
}

interface BookForm {
  title: string;
  author: string;
  publisher: string;
  page_count: string;
  publication_year: string;
  description: string;
  category_id: string;
  isbn: string;
  keywords: string;
  cost_price: string;
  base_price: string;
  sale_price: string;
  cover_url: string;
  seriesIds: string[];
  /** Extra categories beyond the required category_id above — same
   *  additive shape as seriesIds. */
  additionalCategoryIds: string[];
}

const emptyForm: BookForm = {
  title: '',
  author: '',
  publisher: '',
  page_count: '',
  publication_year: '',
  description: '',
  category_id: '',
  isbn: '',
  keywords: '',
  cost_price: '',
  base_price: '',
  sale_price: '',
  cover_url: '',
  seriesIds: [],
  additionalCategoryIds: [],
};

const emptyVariant = (): VariantForm => ({
  _key: Date.now().toString() + Math.random(),
  variant_name: 'ورق عادي',
  variant_type: 'مادي',
  sku: '',
  iap_product_id: '',
  cost_price: '',
  base_price: '',
  sale_price: '',
  sale_channel: 'all',
  stock: '0',
  min_stock: '5',
  weight_kg: '0.3',
});

const VARIANT_NAMES = ['ورق عادي', 'مقاس 24*17', 'A4', 'كوشيه', 'إلكتروني'];
// A bundle is made of paper copies only.
const BUNDLE_VARIANT_NAMES = VARIANT_NAMES.filter((n) => n !== 'إلكتروني');
const CUSTOM_VARIANT_NAME = '__custom__';

const STAT_CARD_STYLE: Record<BookStatCard['key'], { color: string; bg: string }> = {
  all: { color: 'text-blue-700', bg: 'bg-blue-50' },
  active: { color: 'text-green-700', bg: 'bg-green-50' },
  hidden: { color: 'text-red-600', bg: 'bg-red-50' },
  digital: { color: 'text-purple-700', bg: 'bg-purple-50' },
  bundles: { color: 'text-amber-700', bg: 'bg-amber-50' },
};

interface BundleVariantForm {
  _key: string;
  /** Saved copy id; absent until the bundle is saved. */
  id?: string;
  variant_name: string;
  items: BundleItemDraft[];
  price: string;
  /** Until the admin types a price, it follows the live سعر البناء. */
  priceTouched: boolean;
  /** An e-book series' product id in App Store Connect / Google Play (empty for a paper bundle). */
  iap_product_id: string;
}

const emptyBundleVariant = (name = BUNDLE_VARIANT_NAMES[0]): BundleVariantForm => ({
  _key: Date.now().toString() + Math.random(),
  variant_name: name,
  items: [],
  price: '',
  priceTouched: false,
  iap_product_id: '',
});

/** Preset copy names plus «مخصص», which opens a box for any other name. */
function VariantNameField({
  value,
  onChange,
  presets,
  className = 'w-36',
}: {
  value: string;
  onChange: (name: string) => void;
  presets: string[];
  className?: string;
}) {
  const isPreset = presets.includes(value);
  return (
    <>
      <select
        value={isPreset ? value : CUSTOM_VARIANT_NAME}
        onChange={(e) => onChange(e.target.value === CUSTOM_VARIANT_NAME ? '' : e.target.value)}
        className={`input-field text-sm py-1.5 h-auto ${className}`}
      >
        {presets.map((t) => (
          <option key={t}>{t}</option>
        ))}
        <option value={CUSTOM_VARIANT_NAME}>مخصص</option>
      </select>
      {!isPreset && (
        <input
          type="text"
          autoFocus
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="اكتب اسم النوع"
          className={`input-field text-sm py-1.5 h-auto ${className}`}
        />
      )}
    </>
  );
}

const typeConfig: Record<string, string> = {
  'ورقي': 'bg-blue-100 text-blue-700',
  'رقمي': 'bg-purple-100 text-purple-700',
  'ورقي ورقمي': 'bg-teal-100 text-teal-700',
};

// Both storage buckets (book-covers, product-images) only accept these
// three mime types and reject anything else server-side — a plain
// `file.type.startsWith('image/')` check (the pattern used elsewhere in
// this codebase, e.g. HeroSlides.tsx) still lets HEIC through, since
// "image/heic" does start with "image/". HEIC is also the *default*
// photo format on iPhone, so it's the single most likely real-world
// trigger for "فشل رفع الصورة" — catching it here with a clear message
// beats a raw "mime type image/heic is not supported" toast from the
// storage API after the round-trip already happened.
const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_IMAGE_MB = 5;

function validateImageFile(file: File): string | null {
  if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
    return 'صيغة الصورة غير مدعومة — لازم تكون JPG أو PNG أو WEBP. لو الصورة من آيفون فهي غالبًا HEIC، حوّلها الأول (فيه خيار "الأكثر توافقًا" في إعدادات الكاميرا بيخليها JPG تلقائيًا).';
  }
  if (file.size > MAX_IMAGE_MB * 1024 * 1024) {
    return `حجم الصورة أكبر من ${MAX_IMAGE_MB} ميجابايت — قلّل حجمها وحاول تاني.`;
  }
  return null;
}

function deriveType(variants: VariantForm[]): Product['type'] {
  const hasD = variants.some((v) => v.variant_type === 'رقمي');
  const hasP = variants.some((v) => v.variant_type === 'مادي');
  return hasD && hasP ? 'ورقي ورقمي' : hasD ? 'رقمي' : 'ورقي';
}

function toNumber(value: string, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function getVariantSalePrice(v: VariantForm) {
  const base = toNumber(v.base_price);
  const sale = toNumber(v.sale_price, base);
  return sale > 0 ? sale : base;
}

function getVariantSummary(variants: VariantForm[]) {
  const valid = variants
    .map((v) => ({
      cost: toNumber(v.cost_price),
      base: toNumber(v.base_price),
      sale: getVariantSalePrice(v),
    }))
    .filter((v) => v.base > 0 && v.sale > 0);

  if (valid.length === 0) {
    return {
      minPrice: 0,
      maxPrice: 0,
      minCost: 0,
      minProfit: 0,
      hasDiscount: false,
    };
  }

  const minPrice = Math.min(...valid.map((v) => v.sale));
  const maxPrice = Math.max(...valid.map((v) => v.sale));
  const minCost = Math.min(...valid.map((v) => v.cost));
  const minProfit = Math.min(...valid.map((v) => v.sale - v.cost));
  const hasDiscount = valid.some((v) => v.sale < v.base);

  return { minPrice, maxPrice, minCost, minProfit, hasDiscount };
}

function formatPriceRange(min: number, max: number, currencySymbol: string) {
  if (!min && !max) return '—';
  if (min === max) return `${min.toLocaleString()} ${currencySymbol}`;
  return `من ${min.toLocaleString()} إلى ${max.toLocaleString()} ${currencySymbol}`;
}

function getProductVariantSummary(product: Product) {
  const variants = product.product_variants ?? [];
  const prices = variants
    .map((v) => Number(v.sale_price ?? v.price ?? v.base_price ?? 0))
    .filter((price) => price > 0);

  if (prices.length === 0) {
    const fallback = Number(product.sale_price ?? product.base_price ?? 0);
    return {
      minPrice: fallback,
      maxPrice: fallback,
      count: 0,
    };
  }

  return {
    minPrice: Math.min(...prices),
    maxPrice: Math.max(...prices),
    count: variants.length,
  };
}

function ImageGallery({
  productId,
  coverUrl,
  editions = [],
  onNewCoverUrl,
}: {
  productId: string;
  /** The book's main image as the form has it right now (empty when it has none). */
  coverUrl: string;
  /** The book's saved editions. With more than one, each picture can be tied to one of them. */
  editions?: { id: string; name: string }[];
  onNewCoverUrl: (url: string) => void;
}) {
  const { data: images = [], isLoading } = useProductImages(productId);
  const qc = useQueryClient();
  const deleteMutation = useDeleteProductImage();
  const setPrimaryMutation = useSetPrimaryImage();
  const setEditionMutation = useSetImageEdition();
  const byEdition = editions.length > 1;
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Shared by both the click-to-pick input and drag-and-drop — either path
  // ends up with a plain File[] here.
  const processFiles = async (allFiles: File[]) => {
    if (!allFiles.length) return;

    const files = allFiles.filter((file) => {
      const err = validateImageFile(file);
      if (err) toast.error(`${file.name}: ${err}`);
      return !err;
    });
    if (!files.length) return;

    setUploading(true);
    try {
      // Extra photos never take over the cover: it stays the main image. Only
      // a book with no cover at all gets its first upload as the cover, so it
      // isn't left without one.
      let needsCover = !coverUrl;
      let order = images.length;
      for (const file of files) {
        const url = await uploadProductImage(file, productId);
        const { supabase } = await import('@/lib/supabase');

        const { error } = await supabase.from('product_images').insert({
          product_id: productId,
          url,
          sort_order: order,
          is_primary: needsCover,
        });
        if (error) throw error;
        order += 1;

        // The gallery reads its own query, which doesn't know about a write
        // made here: refresh it so each photo shows up as soon as it's saved
        // (without this the new photos only appeared after saving the book
        // and opening it again).
        void qc.invalidateQueries({ queryKey: ['product-images', productId] });

        if (needsCover) {
          needsCover = false;
          onNewCoverUrl(url);
        }
      }

      toast.success(`تم رفع ${files.length} صورة بنجاح`);
    } catch (err: unknown) {
      toast.error('فشل رفع الصورة: ' + (err instanceof Error ? err.message : String(err)));
    } finally {
      // Also after a failure part-way: the photos that did get saved are listed.
      void qc.invalidateQueries({ queryKey: ['product-images', productId] });
      void qc.invalidateQueries({ queryKey: ['products'] });
      setUploading(false);
    }
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    await processFiles(Array.from(e.target.files ?? []));
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    void processFiles(Array.from(e.dataTransfer.files ?? []));
  };
  const dropZoneHandlers = {
    onDragOver: (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      setDragOver(true);
    },
    onDragLeave: () => setDragOver(false),
    onDrop: handleDrop,
  };

  if (isLoading) {
    return (
      <div className="flex justify-center py-6">
        <Loader2 size={20} className="animate-spin text-gray-400" />
      </div>
    );
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <p className="text-sm font-semibold text-gray-700">{images.length} صورة مضافة</p>
        <button
          onClick={() => inputRef.current?.click()}
          disabled={uploading}
          className="flex items-center gap-2 px-3 py-1.5 bg-blue-50 border border-blue-200 rounded-xl text-xs text-blue-700 hover:bg-blue-100 transition-colors disabled:opacity-60"
        >
          {uploading ? <Loader2 size={12} className="animate-spin" /> : <Upload size={12} />}
          رفع صور جديدة
        </button>
        <input ref={inputRef} type="file" accept="image/*" multiple className="hidden" onChange={handleUpload} />
      </div>

      {images.length === 0 ? (
        <div
          className={`border-2 border-dashed rounded-2xl p-8 text-center cursor-pointer transition-colors ${
            dragOver ? 'border-blue-400 bg-blue-50/50' : 'border-gray-200 hover:border-blue-300'
          }`}
          onClick={() => inputRef.current?.click()}
          {...dropZoneHandlers}
        >
          <ImageIcon size={32} className="text-gray-300 mx-auto mb-2" />
          <p className="text-sm text-gray-400">اضغط لرفع صور المنتج، أو اسحبها هنا</p>
          <p className="text-xs text-gray-300 mt-1">يمكنك رفع أكثر من صورة في نفس الوقت</p>
        </div>
      ) : (
        <>
        {byEdition && (
          <p className="text-xs text-gray-500 mb-3 leading-relaxed">
            لكل صورة اختار النسخة اللي بتظهر معاها: لما العميل يختار النسخة دي في الموقع تتغير الصور ليها. النسخة اللي مالهاش
            صور بتعرض صور الكتاب كلها، والصورة اللي مكتوب عليها «كل النسخ» بتظهر للكل.
          </p>
        )}
        <div className="grid grid-cols-3 sm:grid-cols-4 gap-3">
          {images.map((img) => (
            <div key={img.id} className="flex flex-col gap-1.5">
            <div className="relative group aspect-[3/4] rounded-xl overflow-hidden bg-gray-100 border border-gray-200">
              <img src={img.url} alt={img.alt_text ?? ''} className="w-full h-full object-cover" />
              {img.url === coverUrl && (
                <div className="absolute top-1.5 right-1.5 bg-amber-400 text-white text-xs px-1.5 py-0.5 rounded-lg flex items-center gap-1">
                  <Star size={9} fill="white" />
                  رئيسية
                </div>
              )}

              <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-2">
                {img.url !== coverUrl && (
                  <button
                    onClick={() => {
                      setPrimaryMutation.mutate({ imageId: img.id, productId, imageUrl: img.url });
                      onNewCoverUrl(img.url);
                    }}
                    title="تعيين كرئيسية"
                    className="p-1.5 bg-amber-400 rounded-lg text-white hover:bg-amber-500"
                  >
                    <Star size={13} />
                  </button>
                )}

                <button
                  onClick={() => deleteMutation.mutate({ id: img.id, url: img.url })}
                  title="حذف"
                  className="p-1.5 bg-red-500 rounded-lg text-white hover:bg-red-600"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            </div>
            {byEdition && (
              <select
                value={img.variant_id ?? ''}
                onChange={(e) => setEditionMutation.mutate({ imageId: img.id, variantId: e.target.value || null })}
                disabled={setEditionMutation.isPending}
                aria-label="النسخة اللي بتظهر معاها الصورة"
                data-testid="image-edition"
                className="w-full text-xs rounded-lg border border-gray-200 bg-white px-1.5 py-1.5 text-gray-700 focus:outline-none focus:border-blue-400"
              >
                <option value="">كل النسخ</option>
                {editions.map((edition) => (
                  <option key={edition.id} value={edition.id}>{edition.name}</option>
                ))}
              </select>
            )}
            </div>
          ))}

          <div
            className={`aspect-[3/4] rounded-xl border-2 border-dashed flex items-center justify-center cursor-pointer transition-colors ${
              dragOver ? 'border-blue-400 bg-blue-50/50' : 'border-gray-200 hover:border-blue-300'
            }`}
            onClick={() => inputRef.current?.click()}
            {...dropZoneHandlers}
          >
            <div className="text-center">
              <Plus size={20} className="text-gray-300 mx-auto mb-1" />
              <p className="text-xs text-gray-400">إضافة</p>
            </div>
          </div>
        </div>
        </>
      )}
    </div>
  );
}

/** A photo picked for a book that isn't saved yet: held in the browser until the book is. */
interface PendingImage {
  id: string;
  file: File;
  preview: string;
}

/**
 * The gallery for a NEW book. ImageGallery needs an existing book to upload
 * against, so here the photos are only picked (several at once, by click or
 * drag-and-drop) and previewed; they're uploaded when the book is saved. The
 * cover has its own box above, so these are the book's other photos.
 */
function PendingImagesPicker({
  images,
  onChange,
}: {
  images: PendingImage[];
  onChange: (next: PendingImage[]) => void;
}) {
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const addFiles = (all: File[]) => {
    const added: PendingImage[] = [];
    for (const file of all) {
      const err = validateImageFile(file);
      if (err) {
        toast.error(`${file.name}: ${err}`);
        continue;
      }
      added.push({ id: `${Date.now()}-${added.length}-${file.name}`, file, preview: URL.createObjectURL(file) });
    }
    if (added.length > 0) onChange([...images, ...added]);
  };

  const remove = (id: string) => {
    const gone = images.find((img) => img.id === id);
    if (gone) URL.revokeObjectURL(gone.preview);
    onChange(images.filter((img) => img.id !== id));
  };

  const dropZoneHandlers = {
    onDragOver: (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      setDragOver(true);
    },
    onDragLeave: () => setDragOver(false),
    onDrop: (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      setDragOver(false);
      addFiles(Array.from(e.dataTransfer.files ?? []));
    },
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <p className="text-sm font-semibold text-gray-700">
          {images.length === 0 ? 'لسه مفيش صور' : `${images.length} صورة هتتضاف مع الكتاب`}
        </p>
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="flex items-center gap-2 px-3 py-1.5 bg-blue-50 border border-blue-200 rounded-xl text-xs text-blue-700 hover:bg-blue-100 transition-colors"
        >
          <Upload size={12} />
          رفع صور
        </button>
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          data-testid="pending-images-input"
          onChange={(e) => {
            addFiles(Array.from(e.target.files ?? []));
            e.target.value = '';
          }}
        />
      </div>

      {images.length === 0 ? (
        <div
          className={`border-2 border-dashed rounded-2xl p-8 text-center cursor-pointer transition-colors ${
            dragOver ? 'border-blue-400 bg-blue-50/50' : 'border-gray-200 hover:border-blue-300'
          }`}
          onClick={() => inputRef.current?.click()}
          {...dropZoneHandlers}
        >
          <ImageIcon size={32} className="text-gray-300 mx-auto mb-2" />
          <p className="text-sm text-gray-400">اضغط لرفع صور المنتج، أو اسحبها هنا</p>
          <p className="text-xs text-gray-300 mt-1">اختار كل الصور مرة واحدة. الغلاف ليه خانته فوق</p>
        </div>
      ) : (
        <div className="grid grid-cols-3 sm:grid-cols-4 gap-3">
          {images.map((img) => (
            <div
              key={img.id}
              data-testid="pending-image"
              className="relative group aspect-[3/4] rounded-xl overflow-hidden bg-gray-100 border border-gray-200"
            >
              <img src={img.preview} alt="" className="w-full h-full object-cover" />
              <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity flex items-center justify-center">
                <button
                  type="button"
                  onClick={() => remove(img.id)}
                  title="حذف"
                  className="p-1.5 bg-red-500 rounded-lg text-white hover:bg-red-600"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            </div>
          ))}

          <div
            className={`aspect-[3/4] rounded-xl border-2 border-dashed flex items-center justify-center cursor-pointer transition-colors ${
              dragOver ? 'border-blue-400 bg-blue-50/50' : 'border-gray-200 hover:border-blue-300'
            }`}
            onClick={() => inputRef.current?.click()}
            {...dropZoneHandlers}
          >
            <div className="text-center">
              <Plus size={20} className="text-gray-300 mx-auto mb-1" />
              <p className="text-xs text-gray-400">إضافة</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function Books() {
  const { selectedCountry, currencySymbol } = useCountry();

  const { data: products = [], isLoading, isError } = useProducts();
  const { data: categories = [] } = useCategories();
  const { data: allSeries = [] } = useBookSeries();
  // sections live only in the catalog tree: a book is in a section through the series or category it is filed under
  const { data: catalogNodes = [] } = useCatalogNodes();
  const nodeById = useMemo(() => indexNodes(catalogNodes), [catalogNodes]);
  const sections = useMemo(
    () => buildTree(catalogNodes, 'web', new Set(catalogNodes.map((n) => n.id))).filter((r) => r.node.type === 'section').map((r) => r.node),
    [catalogNodes],
  );

  const upsertMutation = useUpsertProduct();
  const deleteMutation = useDeleteProduct();
  const toggleMutation = useToggleProductStatus();

  // A book inside bundles on sale can be hidden as a product of its own only
  // (they keep selling it) or from the bundles too — so the admin chooses.
  // If the lookup itself fails the hide goes ahead: the prompt is advice, not
  // a gate.
  const [hidePrompt, setHidePrompt] = useState<{ product: Product; plan: HideBookPlan } | null>(null);

  // Saving a changed selling price of a book that sits inside bundles asks, before anything is saved, whether the bundles'
  // prices follow by the same amount (see BundlePriceShiftDialog). The save waits on the answer through a promise.
  type ShiftAnswer = { kind: 'apply'; rows: BundleShiftRow[] } | { kind: 'keep' } | { kind: 'cancel' };
  const [shiftPrompt, setShiftPrompt] = useState<{ bookTitle: string; rows: BundleShiftRow[] } | null>(null);
  const shiftResolver = useRef<((answer: ShiftAnswer) => void) | null>(null);
  const [checkingBundles, setCheckingBundles] = useState(false);
  const applyBundleShifts = useApplyBundlePriceShifts();
  const askBundleShift = (bookTitle: string, rows: BundleShiftRow[]) =>
    new Promise<ShiftAnswer>((resolve) => {
      shiftResolver.current = resolve;
      setShiftPrompt({ bookTitle, rows });
    });
  // Only the first answer counts: a button click closes the dialog, which also reports "closed" a moment later.
  const answerBundleShift = (answer: ShiftAnswer) => {
    const resolve = shiftResolver.current;
    if (!resolve) return;
    shiftResolver.current = null;
    setShiftPrompt(null);
    resolve(answer);
  };

  const handleToggleStatus = async (product: Product) => {
    if (product.is_active && !product.is_bundle) {
      const plan = await loadHideBookPlan(product.id).catch(() => ({ bundles: [] }) as HideBookPlan);
      if (plan.bundles.length > 0) {
        setHidePrompt({ product, plan });
        return;
      }
    }
    toggleMutation.mutate({ id: product.id, is_active: !product.is_active, title: product.title });
  };

  // Safety net for the drag-and-drop image boxes below: a browser's default
  // behavior for a file dropped anywhere OUTSIDE a designated drop target is
  // to navigate the whole tab to that file — which would silently wipe out
  // an in-progress, unsaved edit to a book. The boxes' own onDrop handlers
  // already preventDefault for an on-target drop; this just makes a
  // near-miss a no-op instead of losing the form.
  useEffect(() => {
    const stop = (e: DragEvent) => e.preventDefault();
    window.addEventListener('dragover', stop);
    window.addEventListener('drop', stop);
    return () => {
      window.removeEventListener('dragover', stop);
      window.removeEventListener('drop', stop);
    };
  }, []);

  // Pre-fills from ?q=... — the header's global search box lands here with
  // the query attached, since books are the one thing worth a quick-search.
  const [searchParams, setSearchParams] = useSearchParams();
  const [search, setSearch] = useState(() => searchParams.get('q') ?? '');
  useEffect(() => {
    const q = searchParams.get('q');
    if (q) setSearch(q);
  }, [searchParams]);
  const [filterType, setFilterType] = useState('الكل');
  const [filterActive, setFilterActive] = useState('الكل');
  const [filterCategory, setFilterCategory] = useState('الكل');
  const [filterSeries, setFilterSeries] = useState('الكل');
  const [filterSection, setFilterSection] = useState('الكل');
  const [sortBy, setSortBy] = useState('created_at');
  const [showFilters, setShowFilters] = useState(false);
  const [showNames, setShowNames] = useState(false);

  const [showModal, setShowModal] = useState(false);
  const [editProduct, setEditProduct] = useState<Product | null>(null);
  const [form, setForm] = useState<BookForm>(emptyForm);
  const [variants, setVariants] = useState<VariantForm[]>([]);
  // Removing a saved copy that has orders asks first (see RemoveVariantDialog).
  const [removeVariantPrompt, setRemoveVariantPrompt] = useState<RemoveVariantPrompt | null>(null);
  const removeVariantByKey = (key: string) => setVariants((prev) => prev.filter((v) => v._key !== key));
  const requestRemoveVariant = async (variant: VariantForm) => {
    const wasSaved = editProduct?.product_variants?.some((pv) => pv.id === variant._key);
    if (!wasSaved) {
      removeVariantByKey(variant._key); // never saved: nothing can refer to it
      return;
    }
    let orders = -1;
    try {
      const { supabase } = await import('@/lib/supabase');
      const { count, error } = await supabase
        .from('order_items')
        .select('id', { count: 'exact', head: true })
        .eq('variant_id', variant._key);
      if (!error) orders = count ?? 0;
    } catch {
      // can't tell: ask anyway
    }
    if (orders === 0) removeVariantByKey(variant._key);
    else setRemoveVariantPrompt({ key: variant._key, name: variant.variant_name, orders });
  };
  const [activeTab, setActiveTab] = useState<'info' | 'variants' | 'media'>('info');

  // Book vs bundle (مجموعة) — picked when adding, fixed afterwards.
  const [productKind, setProductKind] = useState<'single' | 'bundle'>('single');
  const isBundle = productKind === 'bundle';
  // A bundle is paper copies (shipped, with stock) or an e-book series (digital copies, one purchase for all). Fixed
  // when adding, like the product kind.
  const [bundleKind, setBundleKind] = useState<BundleKind>('paper');
  const isSeries = isBundle && bundleKind === 'digital';
  const switchBundleKind = (kind: BundleKind) => {
    if (kind === bundleKind) return;
    setBundleKind(kind);
    const first = emptyBundleVariant(kind === 'digital' ? DIGITAL_BUNDLE_VARIANT_NAME : BUNDLE_VARIANT_NAMES[0]);
    setBundleVariants([first]);
    setActiveBundleKey(first._key);
  };
  // Each copy of a bundle (ورق عادي، مقاس 24*17، ...) has its own books and price.
  const [bundleVariants, setBundleVariants] = useState<BundleVariantForm[]>(() => [emptyBundleVariant()]);
  const [activeBundleKey, setActiveBundleKey] = useState('');

  const componentOptions = useMemo(() => buildComponentOptions(products, bundleKind), [products, bundleKind]);
  const componentById = useMemo(
    () => new Map(componentOptions.map((o) => [o.variant_id, o])),
    [componentOptions]
  );
  // Every copy of either kind, for the product list (it shows paper bundles and series side by side).
  const allComponentById = useMemo(
    () => new Map([...buildComponentOptions(products, 'paper'), ...buildComponentOptions(products, 'digital')].map((o) => [o.variant_id, o])),
    [products]
  );
  const bundleSummaries = useMemo(
    () => new Map(bundleVariants.map((bv) => [bv._key, computeBundleSummary(bv.items, componentById, bundleKind)])),
    [bundleVariants, componentById, bundleKind]
  );
  const activeBundle = bundleVariants.find((bv) => bv._key === activeBundleKey) ?? bundleVariants[0];
  const bundlePriceOf = (bv: BundleVariantForm) => {
    if (bv.priceTouched) return bv.price;
    const build = bundleSummaries.get(bv._key)?.buildPrice ?? 0;
    return build > 0 ? String(build) : '';
  };
  const updateBundleVariant = (key: string, patch: Partial<BundleVariantForm>) =>
    setBundleVariants((prev) => prev.map((bv) => (bv._key === key ? { ...bv, ...patch } : bv)));

  const addBundleVariant = () => {
    const used = new Set(bundleVariants.map((bv) => bv.variant_name));
    const name = BUNDLE_VARIANT_NAMES.find((n) => !used.has(n)) ?? '';
    // Starts from the copy on screen, swapping each book for its copy with
    // the new name when the book has one — the usual case is the same
    // series in another size.
    const source = activeBundle?.items ?? [];
    const { items, unmatched } = copyItemsToVariantName(source, name, componentOptions);
    const next = { ...emptyBundleVariant(name), items };
    setBundleVariants((prev) => [...prev, next]);
    setActiveBundleKey(next._key);
    if (source.length > 0) {
      toast.info(
        unmatched === 0
          ? `اتنسخت الكتب بنسخها «${name}». راجعها وحدد السعر`
          : `اتنسخت الكتب، و${unmatched} منها ملهاش نسخة «${name || 'بالاسم ده'}» فاتحطت بنسختها الحالية. راجعها`
      );
    }
  };

  const removeBundleVariant = (key: string) => {
    const remaining = bundleVariants.filter((bv) => bv._key !== key);
    setBundleVariants(remaining);
    if (activeBundleKey === key) setActiveBundleKey(remaining[0]?._key ?? '');
  };

  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [coverPreview, setCoverPreview] = useState<string>('');
  // Photos picked for a book that isn't saved yet (see PendingImagesPicker).
  const [pendingImages, setPendingImages] = useState<PendingImage[]>([]);
  const clearPendingImages = () => {
    setPendingImages((prev) => {
      prev.forEach((img) => URL.revokeObjectURL(img.preview));
      return [];
    });
  };

  // Uploads the pending photos for a new book, one by one; a photo that fails
  // is reported and skipped, like the cover.
  const uploadPendingImages = async (folderId: string): Promise<{ url: string }[]> => {
    const uploaded: { url: string }[] = [];
    for (const [i, image] of pendingImages.entries()) {
      try {
        uploaded.push({ url: await uploadProductImage(image.file, folderId, `-${i}`) });
      } catch (err) {
        toast.error(`فشل رفع الصورة ${image.file.name}: ` + (err instanceof Error ? err.message : String(err)));
      }
    }
    return uploaded;
  };
  const [ebookFile, setEbookFile] = useState<File | null>(null);
  const [ebookPath, setEbookPath] = useState<string>('');
  const [uploading, setUploading] = useState(false);
  const [ebookUploadProgress, setEbookUploadProgress] = useState<number | null>(null);
  const [ebookPreviewLoading, setEbookPreviewLoading] = useState(false);
  const [ebookFormat, setEbookFormat] = useState<string>('');
  const [ebookSizeMb, setEbookSizeMb] = useState<number | null>(null);
  const [ebookOriginalFilename, setEbookOriginalFilename] = useState<string>('');
  // A PDF over the 50 MB limit is shrunk in the browser as soon as it is picked.
  const [ebookPreparing, setEbookPreparing] = useState<CompressionProgress | null>(null);
  const [ebookShrunkFrom, setEbookShrunkFrom] = useState<number | null>(null);
  const ebookAbortRef = useRef<AbortController | null>(null);

  const coverInputRef = useRef<HTMLInputElement>(null);
  const ebookInputRef = useRef<HTMLInputElement>(null);

  // Closing the form (or leaving the page) drops a compression that is still running.
  useEffect(() => {
    if (!showModal) ebookAbortRef.current?.abort();
  }, [showModal]);
  useEffect(() => () => ebookAbortRef.current?.abort(), []);

  const variantSummary = getVariantSummary(variants);

  const filtered = products
    .filter((p) => {
      const s = search.toLowerCase();
      const ms =
        p.title.toLowerCase().includes(s) ||
        p.author.toLowerCase().includes(s) ||
        (p.isbn ?? '').includes(s);
      const mt = bookMatchesType(p, filterType);
      const ma = bookMatchesStatus(p, filterActive);
      // the same rule as «السلاسل والتصنيفات ← الكتب»: the book's own places count, and everything inside a section / series / category
      const places = filterCategory === 'الكل' && filterSeries === 'الكل' && filterSection === 'الكل' ? [] : linksFromProduct(p);
      const mc = filterCategory === 'الكل' || bookInNode(places, nodeById, filterCategory);
      const msr = filterSeries === 'الكل' || bookInNode(places, nodeById, filterSeries);
      const msec = filterSection === 'الكل' || bookInNode(places, nodeById, filterSection);
      return ms && mt && ma && mc && msr && msec;
    })
    .sort((a, b) => {
      if (sortBy === 'base_price') return b.base_price - a.base_price;
      if (sortBy === 'title') return a.title.localeCompare(b.title, 'ar');
      return b.created_at.localeCompare(a.created_at);
    });

  const openAdd = () => {
    clearPendingImages();
    setEditProduct(null);
    setForm(emptyForm);
    setVariants([]);
    setCoverFile(null);
    setCoverPreview('');
    setEbookFile(null);
    setEbookShrunkFrom(null);
    setEbookPath('');
    setEbookUploadProgress(null);
    setEbookFormat('');
    setEbookSizeMb(null);
    setEbookOriginalFilename('');
    setProductKind('single');
    setBundleKind('paper');
    const first = emptyBundleVariant();
    setBundleVariants([first]);
    setActiveBundleKey(first._key);
    setActiveTab('info');
    setShowModal(true);
  };

  const openEdit = (p: Product) => {
    clearPendingImages();
    savedSnapshot.current = null;
    setEditProduct(p);
    setProductKind(p.is_bundle ? 'bundle' : 'single');
    setBundleKind(p.is_bundle ? bundleKindOf(p) : 'paper');
    if (p.is_bundle) {
      const itemsByVariant = bundleItemsByVariant(p);
      const copies: BundleVariantForm[] = (p.product_variants ?? []).map((v) => ({
        _key: v.id,
        id: v.id,
        variant_name: v.variant_name,
        items: itemsByVariant.get(v.id) ?? [],
        price: String(v.sale_price ?? v.price ?? ''),
        priceTouched: true,
        iap_product_id: v.iap_product_id ?? '',
      }));
      const list = copies.length ? copies : [emptyBundleVariant()];
      setBundleVariants(list);
      setActiveBundleKey(list[0]._key);
    } else {
      const first = emptyBundleVariant();
      setBundleVariants([first]);
      setActiveBundleKey(first._key);
    }
    setForm({
      title: p.title,
      author: p.author,
      publisher: p.publisher ?? '',
      page_count: p.page_count == null ? '' : String(p.page_count),
      publication_year: p.publication_year == null ? '' : String(p.publication_year),
      description: p.description ?? '',
      category_id: p.category_id ?? '',
      isbn: p.isbn ?? '',
      keywords: (p.keywords ?? []).join('، '),
      cost_price: String(p.cost_price),
      base_price: String(p.base_price),
      sale_price: String(p.sale_price ?? ''),
      cover_url: p.cover_url ?? '',
      seriesIds: (p.product_series ?? []).map((s) => s.series_id),
      additionalCategoryIds: (p.product_categories ?? []).map((c) => c.category_id),
    });
    setVariants(
      (p.product_variants ?? []).map((v) => ({
        _key: v.id,
        variant_name: v.variant_name,
        variant_type: v.variant_type,
        sku: v.sku ?? '',
        iap_product_id: v.iap_product_id ?? '',
        cost_price: String(v.cost_price ?? 0),
        base_price: String(v.base_price ?? v.price ?? 0),
        sale_price: String(v.sale_price ?? v.price ?? v.base_price ?? 0),
        sale_channel: isSaleChannel(v.sale_channel) ? v.sale_channel : 'all',
        stock: String(v.stock ?? 0),
        min_stock: String(v.min_stock ?? 5),
        weight_kg: String(v.weight_kg ?? 0.3),
      }))
    );
    // electronic_books is embedded as a single object (product_id is
    // UNIQUE, one ebook per product) — was read as `?.[0]`, which is
    // always undefined on a plain object, so an already-uploaded file
    // never showed as uploaded when reopening the edit form.
    setEbookPath(p.electronic_books?.file_path ?? '');
    setEbookFormat(p.electronic_books?.file_format ?? '');
    setEbookSizeMb(p.electronic_books?.file_size_mb ?? null);
    setEbookOriginalFilename(p.electronic_books?.original_filename ?? '');
    setCoverFile(null);
    setCoverPreview('');
    setEbookFile(null);
    setEbookShrunkFrom(null);
    setEbookUploadProgress(null);
    setActiveTab('info');
    setShowModal(true);
  };

  // What the edit form held when it opened, to tell whether "معاينة الكتاب" would show the
  // customer something other than what's on screen. Taken on the first render after the form
  // is filled (state set in openEdit lands together), cleared each time it opens.
  const savedSnapshot = useRef<string | null>(null);
  const formSnapshot = () => JSON.stringify({ form, variants, bundleVariants });
  useEffect(() => {
    if (showModal && editProduct && savedSnapshot.current === null) savedSnapshot.current = formSnapshot();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showModal, editProduct, form, variants, bundleVariants]);
  // A book in an order links here (?book=<id>): open that book's window straight away, then drop the address so Back returns to the
  // order. The id is only ever compared with the loaded books (never put in a query), and a book that is not there says so.
  const bookLinkHandled = useRef<string | null>(null);
  useEffect(() => {
    const wanted = searchParams.get('book');
    if (!wanted) { bookLinkHandled.current = null; return; }
    if (bookLinkHandled.current === wanted || isLoading) return;
    bookLinkHandled.current = wanted;
    const found = isError ? undefined : products.find((p) => p.id === wanted);
    if (found) openEdit(found);
    else toast.info(isError ? 'تعذّر تحميل الكتب. افتح الكتاب من القايمة.' : 'الكتاب ده مش موجود في إدارة الكتب (ممكن يكون اتحذف).');
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete('book');
      return next;
    }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, products, isLoading, isError, setSearchParams]);
  const hasUnsavedChanges = () =>
    (savedSnapshot.current !== null && formSnapshot() !== savedSnapshot.current) ||
    Boolean(coverFile) || pendingImages.length > 0 || Boolean(ebookFile);

  /** Opens the book's page in the store, in a new tab: the version last saved, so it says so first when there are edits on screen. */
  const previewInStore = (product: Product, unsaved = false) => {
    if (!product.is_active) {
      toast.info('الكتاب ده مخفي، فمش هيظهر في المتجر لحد ما تفعّله.');
      return;
    }
    if (unsaved && !confirm('فيه تعديلات لسه ما اتحفظتش، والمتجر هيعرض آخر نسخة محفوظة. تفتح المعاينة برضه؟')) return;
    window.open(storefrontBookUrl(product.id), '_blank', 'noopener,noreferrer');
  };

  // Shared by the click-to-pick input, below, and the cover box's
  // drag-and-drop handler.
  const setCoverFromFile = (file: File) => {
    const err = validateImageFile(file);
    if (err) {
      toast.error(err);
      return;
    }
    setCoverFile(file);
    setCoverPreview(URL.createObjectURL(file));
  };

  const handleCoverSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) setCoverFromFile(file);
    e.target.value = '';
  };

  const [coverDragOver, setCoverDragOver] = useState(false);
  const handleCoverDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setCoverDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) setCoverFromFile(file);
  };

  const handleEbookSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;
    // Cleared so the same file can be picked again after a refusal or a cancel.
    input.value = '';

    const check = checkEbookFile(file);
    if (check.kind === 'too-big') {
      toast.error(EBOOK_MESSAGES.tooBigFormat(megabytes(file.size)));
      return;
    }
    if (check.kind === 'ok') {
      setEbookFile(file);
      setEbookShrunkFrom(null);
      toast.success(`تم اختيار الملف: ${file.name}`);
      return;
    }

    // A PDF over the limit: shrink it first, keeping the look of the pages.
    const controller = new AbortController();
    ebookAbortRef.current?.abort();
    ebookAbortRef.current = controller;
    setEbookPreparing({ stage: 'engine' });
    try {
      const result = await compressPdf(file, setEbookPreparing, controller.signal);
      setEbookFile(result.file);
      setEbookShrunkFrom(result.originalBytes);
      toast.success(
        `الملف كان ${megabytes(result.originalBytes)} م.ب واتضغط لـ ${megabytes(result.file.size)} م.ب من غير فقدان ملحوظ في الجودة`,
      );
    } catch (err) {
      if (err instanceof PdfCompressionError && err.code === 'cancelled') toast.info(err.message);
      else toast.error(err instanceof Error ? err.message : EBOOK_MESSAGES.engine);
    } finally {
      if (ebookAbortRef.current === controller) {
        ebookAbortRef.current = null;
        setEbookPreparing(null);
      }
    }
  };

  // Local file, not uploaded yet — a plain blob: URL opened in a new tab
  // lets the browser's own PDF viewer render it, no server round-trip.
  const handlePreviewLocalEbook = () => {
    if (!ebookFile) return;
    window.open(URL.createObjectURL(ebookFile), '_blank', 'noopener');
  };

  // Already-uploaded file — the `ebooks` bucket is private, so this needs
  // a short-lived signed URL (same helper getEbookSignedUrl was written
  // for, just never wired to anything until now) rather than a plain
  // public link. The tab is opened synchronously, in the same tick as the
  // click, *before* the await — opening it only after the signed-url
  // fetch resolves breaks the browser's "was this really a user click"
  // check on window.open and gets silently popup-blocked.
  //
  // Deliberately NOT passing 'noopener' here: it makes window.open()
  // itself return null in real Chrome/Safari (that's the whole point of
  // noopener — no reference back), which silently defeated this exact
  // fix by falling through to the async window.open() every time. The
  // destination is our own signed Supabase URL, never third-party
  // content, so there's nothing noopener would have protected against.
  const handlePreviewUploadedEbook = async () => {
    if (!ebookPath) return;
    const tab = window.open('', '_blank');
    setEbookPreviewLoading(true);
    try {
      const url = await getEbookSignedUrl(ebookPath);
      if (tab) tab.location.href = url;
      else window.open(url, '_blank'); // popup was blocked anyway — last resort
    } catch (err: unknown) {
      tab?.close();
      toast.error(err instanceof Error ? err.message : 'تعذّرت معاينة الملف');
    } finally {
      setEbookPreviewLoading(false);
    }
  };

  const saveBundle = async () => {
    const fail = (bv: BundleVariantForm, message: string) => {
      toast.error(bundleVariants.length > 1 ? `نسخة «${bv.variant_name || 'بدون اسم'}»: ${message}` : message);
      setActiveBundleKey(bv._key);
      setActiveTab('variants');
    };
    if (bundleVariants.length === 0) {
      toast.error('ضيف نسخة واحدة على الأقل للمجموعة');
      setActiveTab('variants');
      return;
    }
    const seenNames = new Set<string>();
    for (const bv of bundleVariants) {
      const name = bv.variant_name.trim();
      if (!name) return fail(bv, 'اكتب اسم النسخة');
      if (seenNames.has(name)) return fail(bv, 'فيه نسخة تانية بنفس الاسم');
      seenNames.add(name);
      if (new Set(bv.items.map((i) => i.component_variant_id)).size < 2) {
        return fail(bv, 'لازم فيها كتابين مختلفين على الأقل');
      }
      if ((bundleSummaries.get(bv._key)?.unknownItems ?? 0) > 0) {
        return fail(bv, isSeries ? 'فيه كتاب اتمسح أو مبقاش له نسخة إلكترونية. شيله الأول' : 'فيه كتاب اتمسح أو مبقاش نسخة ورقية. شيله الأول');
      }
      if (toNumber(bundlePriceOf(bv)) <= 0) return fail(bv, isSeries ? 'أدخل سعر السلسلة' : 'أدخل سعر المجموعة');
      if (isSeries) {
        const iapProblem = iapProductIdError(bv.iap_product_id);
        if (iapProblem) return fail(bv, iapProblem);
      }
    }

    setUploading(true);
    let finalCoverUrl = form.cover_url;
    const tempId = editProduct?.id || `temp-${Date.now()}`;
    if (coverFile) {
      finalCoverUrl = await uploadCoverImage(coverFile, tempId).catch((err) => {
        toast.error('فشل رفع صورة الغلاف: ' + err.message);
        return finalCoverUrl;
      });
    }
    const extraImages = editProduct ? [] : await uploadPendingImages(tempId);
    // A book with no cover at all takes its first extra photo as the cover.
    const photoIsCover = !finalCoverUrl && extraImages.length > 0;
    if (photoIsCover) finalCoverUrl = extraImages[0].url;
    setUploading(false);

    // سعر البناء becomes each copy's base_price, so the store shows it
    // struck through next to the bundle price. The database recomputes it
    // whenever a book's price changes; this is just its value right now.
    const copies = bundleVariants.map((bv) => {
      const summary = bundleSummaries.get(bv._key)!;
      const price = toNumber(bundlePriceOf(bv));
      const basePrice = summary.buildPrice > 0 ? summary.buildPrice : price;
      return {
        id: bv.id,
        variant_name: bv.variant_name.trim(),
        // A series' single copy is digital and carries its store product id; a paper bundle's copies are physical.
        variant_type: (isSeries ? 'رقمي' : 'مادي') as 'مادي' | 'رقمي',
        iap_product_id: isSeries ? bv.iap_product_id.trim() || null : null,
        cost_price: summary.totalCost,
        base_price: basePrice,
        sale_price: price,
        price,
        stock: null,
        reserved_stock: 0,
        min_stock: 0,
        weight_kg: summary.weightKg || 0.3,
        bundleItems: bv.items,
      };
    });
    const cheapest = copies.reduce((a, b) => (b.sale_price < a.sale_price ? b : a));

    await upsertMutation.mutateAsync({
      id: editProduct?.id,
      title: form.title,
      author: form.author,
      publisher: form.publisher.trim() || null,
      page_count: form.page_count ? Number(form.page_count) : null,
      publication_year: form.publication_year ? Number(form.publication_year) : null,
      description: form.description || undefined,
      cover_url: finalCoverUrl || undefined,
      category_id: form.category_id || undefined,
      keywords: form.keywords
        ? form.keywords.split('،').map((k) => k.trim()).filter(Boolean)
        : [],
      type: isSeries ? 'رقمي' : 'ورقي',
      is_bundle: true,
      cost_price: cheapest.cost_price,
      base_price: cheapest.base_price,
      sale_price: cheapest.sale_price,
      is_active: editProduct ? editProduct.is_active : true,
      variants: copies,
      seriesIds: form.seriesIds,
      additionalCategoryIds: form.additionalCategoryIds,
      additionalImages: extraImages.map((img, idx) => ({ url: img.url, is_primary: photoIsCover && idx === 0 })),
    });
    clearPendingImages();
    setShowModal(false);
  };

  const handleSave = async () => {
    if (form.page_count && (!Number.isInteger(Number(form.page_count)) || Number(form.page_count) <= 0)) {
      toast.error('عدد الصفحات لازم يكون رقمًا صحيحًا أكبر من صفر');
      return;
    }
    if (form.publication_year && (!Number.isInteger(Number(form.publication_year)) || Number(form.publication_year) < 1000 || Number(form.publication_year) > 2100)) {
      toast.error('سنة النشر لازم تكون بين 1000 و2100');
      return;
    }
    if (!form.title || !form.author) {
      toast.error('العنوان والمؤلف إلزاميان');
      return;
    }

    if (isBundle) {
      await saveBundle();
      return;
    }

    if (variants.length === 0) {
      toast.error('يجب إضافة نسخة واحدة على الأقل للكتاب');
      setActiveTab('variants');
      return;
    }

    for (const variant of variants) {
      const basePrice = toNumber(variant.base_price);
      const salePrice = getVariantSalePrice(variant);

      if (!variant.variant_name.trim()) {
        toast.error('اسم النسخة مطلوب');
        setActiveTab('variants');
        return;
      }

      if (basePrice <= 0 || salePrice <= 0) {
        toast.error(`أدخل السعر الأساسي وسعر البيع للنسخة: ${variant.variant_name}`);
        setActiveTab('variants');
        return;
      }

      if (salePrice > basePrice) {
        toast.error(`سعر البيع لا يجب أن يكون أكبر من السعر الأساسي في النسخة: ${variant.variant_name}`);
        setActiveTab('variants');
        return;
      }

      if (variant.variant_type === 'مادي' && toNumber(variant.stock) < 0) {
        toast.error(`المخزون لا يمكن أن يكون سالبًا للنسخة: ${variant.variant_name}`);
        setActiveTab('variants');
        return;
      }

      const iapError = variant.variant_type === 'رقمي' ? iapProductIdError(variant.iap_product_id) : null;
      if (iapError) {
        toast.error(`نسخة «${variant.variant_name}»: ${iapError}`);
        setActiveTab('variants');
        return;
      }
    }

    // A saved book whose selling price changed may sit inside bundles: ask about them before anything is uploaded or saved.
    let shiftAnswer: ShiftAnswer = { kind: 'keep' };
    let priceInputs: BookPriceInput[] = [];
    let shiftCountryId: string | null = null;
    if (editProduct) {
      const savedIds = new Set((editProduct.product_variants ?? []).map((pv) => pv.id));
      priceInputs = variants
        .filter((v) => savedIds.has(v._key))
        .map((v) => ({ variantId: v._key, bookTitle: form.title, variantName: v.variant_name, to: getVariantSalePrice(v) }));
      setCheckingBundles(true);
      let rows: BundleShiftRow[] = [];
      try {
        shiftCountryId = await resolveCountryId(selectedCountry?.id);
        rows = await loadBundlePricePlan(priceInputs, shiftCountryId);
      } catch (err) {
        // Saving blind could leave a bundle priced against the old book price without anyone being asked.
        toast.error(`مقدرتش أتأكد لو الكتاب ده جوه مجموعات، فمحفظتش حاجة. جرّب تاني. (${err instanceof Error ? err.message : 'خطأ غير معروف'})`);
        return;
      } finally {
        setCheckingBundles(false);
      }
      if (rows.length > 0) {
        shiftAnswer = await askBundleShift(form.title, rows);
        if (shiftAnswer.kind === 'cancel') return;
      }
    }

    setUploading(true);

    let finalCoverUrl = form.cover_url;
    let finalEbookPath = ebookPath;
    const tempId = editProduct?.id || `temp-${Date.now()}`;

    if (coverFile) {
      finalCoverUrl = await uploadCoverImage(coverFile, tempId).catch((err) => {
        toast.error('فشل رفع صورة الغلاف: ' + err.message);
        return finalCoverUrl;
      });
    }

    const hasDigitalVariant = variants.some((v) => v.variant_type === 'رقمي');
    let uploadedEbook = false;
    if (ebookFile && hasDigitalVariant) {
      setEbookUploadProgress(0);
      finalEbookPath = await uploadEbookFileWithProgress(ebookFile, tempId, setEbookUploadProgress).then((path) => {
        uploadedEbook = true;
        return path;
      }).catch((err) => {
        toast.error('فشل رفع ملف الكتاب: ' + err.message);
        return finalEbookPath;
      });
      setEbookUploadProgress(null);
    }

    const extraImages = editProduct ? [] : await uploadPendingImages(tempId);
    // A book with no cover at all takes its first extra photo as the cover.
    const photoIsCover = !finalCoverUrl && extraImages.length > 0;
    if (photoIsCover) finalCoverUrl = extraImages[0].url;

    setUploading(false);

    const input: UpsertProductInput = {
      id: editProduct?.id,
      title: form.title,
      author: form.author,
      publisher: form.publisher.trim() || null,
      page_count: form.page_count ? Number(form.page_count) : null,
      publication_year: form.publication_year ? Number(form.publication_year) : null,
      description: form.description || undefined,
      cover_url: finalCoverUrl || undefined,
      category_id: form.category_id || undefined,
      isbn: form.isbn || undefined,
      keywords: form.keywords
        ? form.keywords.split('،').map((k) => k.trim()).filter(Boolean)
        : [],
      type: deriveType(variants),
      cost_price: variantSummary.minCost,
      base_price: variantSummary.maxPrice,
      sale_price: variantSummary.minPrice || undefined,
      // Editing a hidden book used to silently republish it; keep whatever
      // visibility it already has.
      is_active: editProduct ? editProduct.is_active : true,
      variants: variants.map((v) => {
        const basePrice = toNumber(v.base_price);
        const salePrice = getVariantSalePrice(v);

        return {
          id: v._key,
          variant_name: v.variant_name,
          variant_type: v.variant_type,
          sku: v.sku || undefined,
          iap_product_id: v.variant_type === 'رقمي' ? v.iap_product_id.trim() || null : null,
          cost_price: toNumber(v.cost_price),
          base_price: basePrice,
          sale_price: salePrice,
          price: salePrice,
          sale_channel: v.sale_channel,
          stock: v.variant_type === 'مادي' ? toNumber(v.stock) : null,
          reserved_stock: 0,
          min_stock: v.variant_type === 'مادي' ? toNumber(v.min_stock, 5) : 0,
          weight_kg: toNumber(v.weight_kg, 0.3),
        };
      }),
      ebookFilePath: finalEbookPath || undefined,
      ebookFileFormat: uploadedEbook && ebookFile ? (ebookFile.name.split('.').pop() || '').toUpperCase() : undefined,
      ebookFileSizeMb: uploadedEbook && ebookFile ? Math.round((ebookFile.size / (1024 * 1024)) * 100) / 100 : undefined,
      ebookOriginalFilename: uploadedEbook && ebookFile ? ebookFile.name : undefined,
      seriesIds: form.seriesIds,
      additionalCategoryIds: form.additionalCategoryIds,
      additionalImages: extraImages.map((img, idx) => ({ url: img.url, is_primary: photoIsCover && idx === 0 })),
    };

    await upsertMutation.mutateAsync(input);
    if (shiftAnswer.kind === 'apply' && shiftCountryId) await moveBundlePrices(shiftAnswer.rows, priceInputs, shiftCountryId);
    clearPendingImages();
    setShowModal(false);
  };

  /** The book is saved; now move the bundles the admin ticked. A failure here never undoes the book: it says so and what to do. */
  const moveBundlePrices = async (rows: BundleShiftRow[], inputs: BookPriceInput[], countryId: string) => {
    const many = rows.length > 1;
    try {
      // Only on top of a book price that really landed: the save does not fail when its country-price write is refused.
      if (!(await bookPricesLanded(inputs, countryId))) throw new Error('سعر الكتاب ماتحفظش بالكامل في الدولة دي');
      const done = await applyBundleShifts.mutateAsync({ countryId, rows });
      if (done.length === 1 && rows.length === 1) {
        toast.success(`اتغيّر سعر مجموعة «${rows[0].bundleTitle}» من ${formatAmount(done[0].from)} لـ ${formatAmount(done[0].to)} ${currencySymbol}`);
      } else {
        toast.success(`اتغيّرت أسعار ${done.length} مجموعات مع سعر الكتاب`);
      }
    } catch (err) {
      toast.error(
        `الكتاب اتحفظ، لكن سعر ${many ? 'المجموعات' : 'المجموعة'} ماتغيّرش (${err instanceof Error ? err.message : 'خطأ غير معروف'}). غيّره بإيدك من ${many ? 'المجموعات' : 'المجموعة'} نفسها.`,
        { duration: 12000 },
      );
    }
  };

  const handleCopy = async (p: Product) => {
    await upsertMutation.mutateAsync({
      title: `${p.title} (نسخة)`,
      author: p.author,
      publisher: p.publisher,
      page_count: p.page_count,
      publication_year: p.publication_year,
      description: p.description,
      cover_url: p.cover_url,
      category_id: p.category_id,
      isbn: undefined,
      keywords: p.keywords,
      type: p.type,
      cost_price: p.cost_price,
      base_price: p.base_price,
      sale_price: p.sale_price,
      variants: (p.product_variants ?? []).map((v) => ({
        ...v,
        id: undefined,
        sku: undefined,
        // A store product id belongs to one copy of one book (unique), so a
        // duplicated book starts without one.
        iap_product_id: null,
        cost_price: v.cost_price ?? 0,
        base_price: v.base_price ?? v.price,
        sale_price: v.sale_price ?? v.price,
        price: v.sale_price ?? v.price,
        stock: v.variant_type === 'مادي' ? v.stock ?? 0 : null,
        reserved_stock: 0,
        min_stock: v.variant_type === 'مادي' ? v.min_stock ?? 5 : 0,
        ...(p.is_bundle ? { bundleItems: bundleItemsByVariant(p).get(v.id) ?? [] } : {}),
      })),
      ...(p.is_bundle ? { is_bundle: true } : {}),
    });
  };

  const tabBtn = (key: 'info' | 'variants' | 'media', label: string) => (
    <button
      onClick={() => setActiveTab(key)}
      className={`px-4 py-2 rounded-xl text-sm font-semibold transition-colors ${
        activeTab === key ? 'bg-blue-700 text-white' : 'text-gray-600 hover:bg-gray-100'
      }`}
    >
      {label}
    </button>
  );

  const isBusy = upsertMutation.isPending || uploading || ebookPreparing !== null || checkingBundles || applyBundleShifts.isPending;
  const hasFilters =
    filterType !== 'الكل' ||
    filterActive !== 'الكل' ||
    filterCategory !== 'الكل' ||
    filterSeries !== 'الكل' ||
    filterSection !== 'الكل' ||
    search;
  const booksFiltersLabel = [
    search && `بحث: ${search}`,
    filterType !== 'الكل' && `النوع: ${typeFilterLabel(filterType)}`,
    filterActive !== 'الكل' && `الحالة: ${filterActive}`,
    filterCategory !== 'الكل' && `التصنيف: ${categories.find((c) => c.id === filterCategory)?.name ?? ''}`,
    filterSection !== 'الكل' && `القسم: ${sections.find((s) => s.id === filterSection)?.name_ar ?? ''}`,
    filterSeries !== 'الكل' && `السلسلة: ${allSeries.find((s) => s.id === filterSeries)?.name ?? ''}`,
  ].filter(Boolean).join(' · ');

  const resetFilters = () => {
    setSearch('');
    setFilterType('الكل');
    setFilterActive('الكل');
    setFilterCategory('الكل');
    setFilterSeries('الكل');
    setFilterSection('الكل');
  };

  return (
    <Layout>
      {showNames && <NamesManagerDialog onClose={() => setShowNames(false)} />}
      <div className="fade-in" dir="rtl">
        <BooksTabs />
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
          <div>
            <h1 className="section-title">إدارة الكتب</h1>
            <p className="section-subtitle">
              إضافة وتعديل وحذف الكتب — {selectedCountry?.name ? `كتب ${selectedCountry.name}` : 'جميع الكتب'}
            </p>
            <div className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1 rounded-xl bg-blue-50 text-blue-700">
              <Globe2 size={12} />
              {selectedCountry?.name ?? 'كل الدول'} · {currencySymbol}
            </div>
          </div>

          <div className="flex gap-2 flex-wrap">
            <button
              onClick={() => setShowFilters((f) => !f)}
              className={`btn-secondary flex items-center gap-2 text-sm ${
                showFilters ? 'bg-blue-50 text-blue-700 border-blue-200' : ''
              }`}
            >
              <Filter size={14} />
              فلترة
              {hasFilters && (
                <span className="w-4 h-4 bg-blue-600 text-white rounded-full text-xs flex items-center justify-center">
                  !
                </span>
              )}
            </button>

            <BooksExportButton filtered={filtered} filtersActive={!!hasFilters} filtersLabel={booksFiltersLabel} />

            <ReportDownloadButton
              title="تقرير الكتب"
              periodHint="قائمة الكتب ونسخها وأسعارها ومخزونها الحالي، مع المبيعات خلال الفترة المختارة."
              filters={{ active: !!hasFilters, label: booksFiltersLabel }}
              columnGroups={BOOKS_REPORT_GROUPS}
              columnsKey="books"
              columnsByBuilder
              build={({ period, generatedAt, applyFilters, columns }) =>
                buildBooksReport(
                  { period, generatedAt, country: selectedCountry, currencySymbol },
                  {
                    products: applyFilters ? filtered : products,
                    keepOrder: applyFilters,
                    filtersLabel: booksFiltersLabel,
                    capped: products.length >= 300,
                    columns,
                    titleOf: (productId) => products.find((b) => b.id === productId)?.title,
                    bundleAvailable: (p, variantId) =>
                      computeBundleSummary(bundleItemsByVariant(p).get(variantId) ?? [], allComponentById, bundleKindOf(p)).available,
                  }
                )
              }
            />

            <button onClick={() => setShowNames(true)} className="btn-secondary flex items-center gap-2 text-sm" data-testid="open-names-manager">
              <Users size={14} />
              المؤلفون والناشرون
            </button>

            <button onClick={openAdd} className="btn-primary flex items-center gap-2">
              <Plus size={16} />
              إضافة كتاب جديد
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-5 gap-4 mb-6">
          {BOOK_STAT_CARDS.map((card) => {
            const style = STAT_CARD_STYLE[card.key];
            const on = filterType === card.type && filterActive === card.status;
            return (
              <button
                key={card.key}
                type="button"
                aria-pressed={on}
                onClick={() => {
                  const next = applyStatCard(card, { type: filterType, status: filterActive });
                  setFilterType(next.type);
                  setFilterActive(next.status);
                }}
                className={`bg-white rounded-2xl p-4 shadow-sm text-center transition-all hover:shadow-md ${
                  on ? 'ring-2 ring-blue-400' : ''
                } ${card.key === 'bundles' ? 'col-span-2 md:col-span-1' : ''}`}
              >
                <div className={`w-10 h-10 ${style.bg} rounded-xl mx-auto flex items-center justify-center mb-2`}>
                  {card.key === 'bundles' ? <Layers size={18} className={style.color} /> : <BookOpen size={18} className={style.color} />}
                </div>
                <p className={`text-xl font-bold ${style.color}`}>{isLoading ? '—' : countForCard(products, card)}</p>
                <p className="text-xs text-gray-500 mt-0.5">{card.label}</p>
              </button>
            );
          })}
        </div>

        <div className="bg-white rounded-2xl p-4 shadow-sm mb-4">
          <div className="relative">
            <input
              type="text"
              placeholder="ابحث بالعنوان، المؤلف، ISBN..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="input-field pr-10"
            />
            <Search size={16} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400" />
          </div>

          {showFilters && (
            <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-6 gap-3 mt-4 pt-4 border-t border-gray-100">
              <select value={filterType} onChange={(e) => setFilterType(e.target.value)} className="input-field">
                <option>الكل</option>
                <option>ورقي</option>
                <option>رقمي</option>
                <option>ورقي ورقمي</option>
                <option value="رقمية">أي نسخة رقمية</option>
                <option value="مجموعة">مجموعات</option>
              </select>

              <select value={filterActive} onChange={(e) => setFilterActive(e.target.value)} className="input-field">
                <option>الكل</option>
                <option>نشط</option>
                <option>مخفي</option>
              </select>

              <select value={filterSection} onChange={(e) => setFilterSection(e.target.value)} className="input-field" aria-label="القسم" data-testid="filter-section">
                <option value="الكل">كل الأقسام</option>
                {sections.map((s) => (
                  <option key={s.id} value={s.id}>{s.name_ar}</option>
                ))}
              </select>

              <select value={filterCategory} onChange={(e) => setFilterCategory(e.target.value)} className="input-field" aria-label="التصنيف" data-testid="filter-category">
                <option value="الكل">كل التصنيفات</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>

              <select value={filterSeries} onChange={(e) => setFilterSeries(e.target.value)} className="input-field" aria-label="السلسلة" data-testid="filter-series">
                <option value="الكل">كل السلاسل</option>
                {allSeries.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>

              <div className="flex gap-2">
                <select value={sortBy} onChange={(e) => setSortBy(e.target.value)} className="input-field flex-1">
                  <option value="created_at">الأحدث</option>
                  <option value="title">العنوان</option>
                  <option value="base_price">السعر</option>
                </select>

                <button onClick={resetFilters} className="btn-secondary whitespace-nowrap">
                  إعادة
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="bg-white rounded-2xl shadow-sm overflow-hidden">
          {isLoading && (
            <div className="flex items-center justify-center py-16 gap-2 text-gray-400">
              <Loader2 size={22} className="animate-spin" />
              <span>جارٍ تحميل الكتب...</span>
            </div>
          )}

          {isError && (
            <div className="flex flex-col items-center justify-center py-16 gap-2 text-red-400">
              <AlertCircle size={28} />
              <span>تعذّر تحميل الكتب</span>
            </div>
          )}

          {!isLoading && !isError && (
            <p className="px-4 pt-3 text-[11px] text-gray-400 flex flex-wrap items-center gap-x-3 gap-y-1" data-testid="books-places-legend">
              <span>مكان الكتاب بالترتيب:</span>
              {(['section', 'primary', 'extra', 'series'] as const).map((k) => (
                <span key={k} className={`px-1.5 py-0.5 rounded-md font-semibold ${CHIP_STYLE[k].box}`}>{CHIP_STYLE[k].label}</span>
              ))}
              <span>الأساسي هو مكان الكتاب الأصلي، والإضافي بيظهر فيه الكتاب كمان. أي نقل في «السلاسل والتصنيفات» بيظهر هنا فورًا.</span>
            </p>
          )}

          {!isLoading && !isError && (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="table-header">
                    <th className="text-right px-4 py-3">الكتاب</th>
                    <th className="text-right px-4 py-3">المكان</th>
                    <th className="text-right px-4 py-3">النوع</th>
                    <th className="text-right px-4 py-3">النسخ</th>
                    <th className="text-right px-4 py-3">التكلفة</th>
                    <th className="text-right px-4 py-3">السعر</th>
                    <th className="text-right px-4 py-3">الربح</th>
                    <th className="text-right px-4 py-3">الحالة</th>
                    <th className="text-right px-4 py-3">إجراء</th>
                  </tr>
                </thead>

                <tbody>
                  {filtered.map((product) => {
                    const summary = getProductVariantSummary(product);
                    const displayPrice = formatPriceRange(summary.minPrice, summary.maxPrice, currencySymbol);
                    const variantCount = summary.count;
                    const variantCosts = (product.product_variants ?? []).map((v) => Number(v.cost_price ?? 0)).filter((v) => v >= 0);
                    const minCost = variantCosts.length > 0 ? Math.min(...variantCosts) : product.cost_price ?? 0;
                    const minProfit = summary.minPrice ? summary.minPrice - minCost : 0;

                    return (
                      <tr key={product.id} className="table-row">
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-3">
                            {product.cover_url ? (
                              <img
                                src={product.cover_url}
                                alt={product.title}
                                className="w-10 h-14 rounded-lg object-cover flex-shrink-0 border border-gray-200"
                              />
                            ) : (
                              <div className="w-10 h-14 rounded-lg bg-gray-100 flex items-center justify-center flex-shrink-0 border border-gray-200">
                                <BookOpen size={16} className="text-gray-300" />
                              </div>
                            )}

                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-gray-800 truncate flex items-center gap-1.5">
                                <span className="truncate">{product.title}</span>
                                {product.is_bundle && (bundleKindOf(product) === 'digital' ? (
                                  <span className="flex-shrink-0 inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-md bg-purple-100 text-purple-800">
                                    <Tablet size={11} />
                                    سلسلة إلكترونية
                                  </span>
                                ) : (
                                  <span className="flex-shrink-0 inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-md bg-amber-100 text-amber-800">
                                    <Layers size={11} />
                                    مجموعة
                                  </span>
                                ))}
                              </p>
                              <p className="text-xs text-gray-400">{product.author}</p>
                              {product.isbn && (
                                <p className="text-xs text-gray-300 mt-0.5 font-mono">{product.isbn}</p>
                              )}
                            </div>
                          </div>
                        </td>

                        <td className="px-4 py-3 text-sm text-gray-600" data-testid="book-places">
                          <PlacementChips links={linksFromProduct(product)} byId={nodeById} />
                        </td>

                        <td className="px-4 py-3">
                          <span className={`status-badge ${typeConfig[product.type] ?? 'bg-gray-100 text-gray-600'}`}>
                            {product.type}
                          </span>
                        </td>

                        <td className="px-4 py-3 text-sm text-gray-600">
                          {product.is_bundle ? (
                            (() => {
                              const itemsByVariant = bundleItemsByVariant(product);
                              const copies = (product.product_variants ?? []).map((v) => {
                                const items = itemsByVariant.get(v.id) ?? [];
                                return { id: v.id, name: v.variant_name, books: items.length, available: computeBundleSummary(items, allComponentById, bundleKindOf(product)).available };
                              });
                              const availClass = (n: number) => `text-xs ${n === 0 ? 'text-red-500 font-semibold' : 'text-gray-400'}`;
                              if (copies.length <= 1) {
                                const only = copies[0] ?? { books: 0, available: 0 };
                                return (
                                  <div className="leading-tight">
                                    <p>{only.books.toLocaleString('ar-EG')} كتب</p>
                                    {bundleKindOf(product) === 'digital'
                                      ? <p className="text-xs text-purple-500">إلكترونية · من غير مخزون</p>
                                      : <p className={availClass(only.available)}>متاح {only.available.toLocaleString('ar-EG')}</p>}
                                  </div>
                                );
                              }
                              return (
                                <div className="leading-tight space-y-0.5">
                                  <p>{copies.length.toLocaleString('ar-EG')} نسخ</p>
                                  {copies.map((c) => (
                                    <p key={c.id} className={availClass(c.available)}>
                                      {c.name}: متاح {c.available.toLocaleString('ar-EG')}
                                    </p>
                                  ))}
                                </div>
                              );
                            })()
                          ) : (
                            variantCount
                          )}
                        </td>

                        <td className="px-4 py-3 text-sm text-gray-600">
                          حسب النسخ
                        </td>

                        <td className="px-4 py-3 text-sm font-bold text-blue-700">
                          {displayPrice}
                        </td>

                        <td className="px-4 py-3">
                          <span className={`text-sm font-bold ${minProfit >= 0 ? 'text-green-600' : 'text-red-500'}`}>
                            {summary.minPrice ? `${minProfit >= 0 ? '+' : ''}${minProfit.toLocaleString()} ${currencySymbol}` : '—'}
                          </span>
                        </td>

                        <td className="px-4 py-3">
                          <span className={`status-badge ${product.is_active ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500'}`}>
                            {product.is_active ? 'نشط' : 'مخفي'}
                          </span>
                        </td>

                        <td className="px-4 py-3">
                          <div className="flex items-center gap-1">
                            <button
                              onClick={() => previewInStore(product)}
                              title={product.is_active ? 'معاينة في المتجر' : 'الكتاب مخفي، مش ظاهر في المتجر'}
                              aria-label={`معاينة ${product.title} في المتجر`}
                              className={`p-1.5 rounded-lg hover:bg-emerald-50 ${product.is_active ? 'text-emerald-600' : 'text-gray-300'}`}
                            >
                              <Eye size={14} />
                            </button>

                            <button
                              onClick={() => openEdit(product)}
                              title="تعديل"
                              className="p-1.5 rounded-lg hover:bg-amber-50 text-amber-600"
                            >
                              <Edit size={14} />
                            </button>

                            <button
                              onClick={() => handleCopy(product)}
                              title="نسخ"
                              className="p-1.5 rounded-lg hover:bg-blue-50 text-blue-600"
                            >
                              <Copy size={14} />
                            </button>

                            <button
                              onClick={() => handleToggleStatus(product)}
                              title={product.is_active ? 'إخفاء' : 'تفعيل'}
                              className="p-1.5 rounded-lg hover:bg-indigo-50 text-indigo-600"
                            >
                              {product.is_active ? <ToggleRight size={14} /> : <ToggleLeft size={14} />}
                            </button>

                            <button
                              onClick={() => {
                                if (confirm(`حذف "${product.title}" نهائيًا؟`)) {
                                  deleteMutation.mutate(product.id);
                                }
                              }}
                              title="حذف"
                              className="p-1.5 rounded-lg hover:bg-red-50 text-red-500"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}

                  {filtered.length === 0 && (
                    <tr>
                      <td colSpan={9} className="text-center py-16 text-gray-400">
                        <BookOpen size={40} className="mx-auto mb-3 text-gray-200" />
                        <p className="font-semibold">لا توجد كتب</p>
                        <p className="text-sm mt-1">لا توجد كتب مرتبطة بهذه الدولة بعد</p>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {showModal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-start justify-center p-4 overflow-y-auto" dir="rtl">
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-3xl my-6">
            <div className="flex items-center justify-between px-6 py-5 border-b border-gray-100">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-blue-100 rounded-xl flex items-center justify-center">
                  {isSeries ? <Tablet size={18} className="text-blue-700" /> : isBundle ? <Layers size={18} className="text-blue-700" /> : <BookOpen size={18} className="text-blue-700" />}
                </div>
                <div>
                  <h2 className="font-bold text-gray-800">
                    {editProduct
                      ? isSeries ? 'تعديل السلسلة الإلكترونية' : isBundle ? 'تعديل المجموعة' : 'تعديل الكتاب'
                      : isSeries ? 'إضافة سلسلة إلكترونية جديدة' : isBundle ? 'إضافة مجموعة جديدة' : 'إضافة كتاب جديد'}
                  </h2>
                  <p className="text-xs text-gray-400">
                    {selectedCountry?.name
                      ? `الأسعار المعروضة تخص ${selectedCountry.name}`
                      : 'أدخل بيانات الكتاب بالكامل'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {editProduct && (
                  <button
                    type="button"
                    onClick={() => previewInStore(editProduct, hasUnsavedChanges())}
                    title={editProduct.is_active ? 'يفتح صفحة الكتاب في المتجر بآخر نسخة محفوظة' : 'الكتاب مخفي، مش ظاهر في المتجر'}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-700 text-sm font-semibold hover:bg-emerald-100"
                  >
                    <ExternalLink size={15} />
                    معاينة الكتاب
                  </button>
                )}
                <button
                  onClick={() => setShowModal(false)}
                  aria-label="إغلاق"
                  className="p-2 rounded-xl hover:bg-gray-100 text-gray-400 hover:text-gray-600"
                >
                  <X size={20} />
                </button>
              </div>
            </div>

            {!editProduct && (
              <div className="px-6 pt-4">
                <p className="text-xs font-semibold text-gray-500 mb-2">نوع المنتج</p>
                <div className="inline-flex bg-gray-100 rounded-xl p-1 gap-1">
                  {([
                    { kind: 'single', label: 'كتاب منفرد', icon: BookOpen },
                    { kind: 'bundle', label: 'مجموعة كتب', icon: Layers },
                    { kind: 'series', label: 'سلسلة إلكترونية', icon: Tablet },
                  ] as const).map(({ kind, label, icon: Icon }) => (
                    <button
                      key={kind}
                      type="button"
                      onClick={() => {
                        setProductKind(kind === 'single' ? 'single' : 'bundle');
                        if (kind !== 'single') switchBundleKind(kind === 'series' ? 'digital' : 'paper');
                      }}
                      className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold transition-colors ${
                        (kind === 'single' ? !isBundle : kind === 'series' ? isSeries : isBundle && !isSeries)
                          ? 'bg-white text-blue-700 shadow-sm'
                          : 'text-gray-500 hover:text-gray-700'
                      }`}
                    >
                      <Icon size={14} />
                      {label}
                    </button>
                  ))}
                </div>
                {isBundle && (
                  <p className="text-xs text-gray-400 mt-2">
                    {isSeries
                      ? 'السلسلة بتتكون من كتب إلكترونية موجودة بالفعل. العميل بيشتريها مرة واحدة ويقرا كل كتبها، ومفيش مخزون ولا شحن. كل كتاب فيها لازم يكون له نسخة إلكترونية بملف.'
                      : 'المجموعة بتتكون من كتب موجودة بالفعل، وبيعها بيخصم من مخزون الكتب نفسها.'}
                  </p>
                )}
              </div>
            )}

            <div className="flex gap-2 px-6 py-4 border-b border-gray-100 bg-gray-50/50">
              {tabBtn('info', '📋 المعلومات الأساسية')}
              {tabBtn('variants', isSeries ? '📚 كتب السلسلة وسعرها' : isBundle ? '📚 نسخ المجموعة' : '📦 أنواع النسخ')}
              {tabBtn('media', '🖼️ الصور والملفات')}
            </div>

            <div className="p-6">
              {activeTab === 'info' && (
                <div className="space-y-4">
                  {selectedCountry?.name && (
                    <div className="bg-blue-50 border border-blue-100 rounded-2xl p-4 text-sm text-blue-700 font-semibold">
                      الأسعار التالية مرتبطة بالدولة الحالية: {selectedCountry.name} · {currencySymbol}
                    </div>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-semibold text-gray-700 mb-1.5">
                        {isSeries ? 'اسم السلسلة' : isBundle ? 'اسم المجموعة' : 'اسم الكتاب'} <span className="text-red-500">*</span>
                      </label>
                      <input
                        value={form.title}
                        onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
                        className="input-field"
                        placeholder={isSeries ? 'مثال: سلسلة النحو بين يديك (إلكترونية)' : isBundle ? 'مثال: سلسلة الفتح الرباني كاملة' : 'مثال: ذاكرة الجسد'}
                      />
                    </div>

                    <AuthorField value={form.author} onChange={(name) => setForm((f) => ({ ...f, author: name }))} />
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <PublisherField value={form.publisher} onChange={(name) => setForm((f) => ({ ...f, publisher: name }))} />
                    <label className="block text-sm font-semibold text-gray-700">عدد الصفحات (اختياري)
                      <input type="number" min={1} step={1} value={form.page_count} onChange={(e) => setForm((f) => ({ ...f, page_count: e.target.value }))} className="input-field mt-1.5" placeholder="مثال: 240" />
                    </label>
                    <label className="block text-sm font-semibold text-gray-700">سنة النشر (اختياري)
                      <input type="number" min={1000} max={2100} step={1} value={form.publication_year} onChange={(e) => setForm((f) => ({ ...f, publication_year: e.target.value }))} className="input-field mt-1.5" placeholder="مثال: 2024" />
                    </label>
                  </div>

                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-1.5">الوصف</label>
                    <textarea
                      value={form.description}
                      onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                      className="input-field resize-none"
                      rows={3}
                      placeholder="وصف مختصر للكتاب..."
                    />
                  </div>

                  <BookPlacementPicker
                    nodes={catalogNodes}
                    categories={categories}
                    series={allSeries}
                    value={{ categoryId: form.category_id, extraIds: form.additionalCategoryIds, seriesIds: form.seriesIds }}
                    onChange={(next) => setForm((f) => ({ ...f, category_id: next.categoryId, additionalCategoryIds: next.extraIds, seriesIds: next.seriesIds }))}
                  />

                  {!isBundle && (
                    <div>
                      <label className="block text-sm font-semibold text-gray-700 mb-1.5">رقم ISBN</label>
                      <input
                        value={form.isbn}
                        onChange={(e) => setForm((f) => ({ ...f, isbn: e.target.value }))}
                        className="input-field"
                        placeholder="978-XXXXXXXXXX"
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-1.5 flex items-center gap-1.5">
                      <Tag size={14} />
                      الكلمات المفتاحية
                    </label>
                    <input
                      value={form.keywords}
                      onChange={(e) => setForm((f) => ({ ...f, keywords: e.target.value }))}
                      className="input-field"
                      placeholder="رواية، أدب، تاريخ — مفصولة بـ ،"
                    />
                  </div>

                  {isBundle && (
                    <div className="bg-blue-50 rounded-2xl p-4">
                      <h4 className="text-sm font-bold text-blue-800 mb-3 flex items-center gap-2">
                        <Layers size={15} />
                        ملخص المجموعة
                      </h4>
                      <p className="text-xs text-blue-700 mb-3 leading-relaxed">
                        {isSeries
                          ? <>كتب السلسلة وسعرها ومعرّف المتجر بيتحددوا من تبويب <b>كتب السلسلة وسعرها</b>. مفيش مخزون ولا شحن.</>
                          : <>النسخ وكتب كل نسخة وسعرها بيتحددوا من تبويب <b>نسخ المجموعة</b>، ومخزون كل نسخة بيتحسب تلقائيًا من مخزون كتبها.</>}
                      </p>
                      <div className="bg-white rounded-xl overflow-hidden">
                        <table className="w-full text-sm">
                          <thead>
                            <tr className="text-xs text-gray-500 border-b border-gray-100">
                              <th className="text-right font-semibold px-3 py-2">النسخة</th>
                              <th className="text-right font-semibold px-3 py-2">الكتب</th>
                              <th className="text-right font-semibold px-3 py-2">السعر</th>
                              <th className="text-right font-semibold px-3 py-2">{isSeries ? 'التسليم' : 'المتاح'}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {bundleVariants.map((bv) => {
                              const s = bundleSummaries.get(bv._key);
                              const price = toNumber(bundlePriceOf(bv));
                              return (
                                <tr key={bv._key} className="border-b border-gray-50 last:border-0">
                                  <td className="px-3 py-2 font-semibold text-gray-800">{bv.variant_name || '—'}</td>
                                  <td className={`px-3 py-2 ${bv.items.length < 2 ? 'text-red-500 font-semibold' : 'text-gray-700'}`}>
                                    {bv.items.length.toLocaleString('ar-EG')}
                                  </td>
                                  <td className="px-3 py-2 font-bold text-blue-700">
                                    {price > 0 ? `${price.toLocaleString()} ${currencySymbol}` : '—'}
                                  </td>
                                  <td className={`px-3 py-2 font-bold ${bv.items.length > 0 && s?.available === 0 ? 'text-red-500' : 'text-gray-800'}`}>
                                    {isSeries ? 'إلكتروني' : (s?.available ?? 0).toLocaleString('ar-EG')}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                      {bundleVariants.some((bv) => bv.items.length < 2) && (
                        <div className="mt-3 bg-red-50 border border-red-100 rounded-xl p-3 text-xs text-red-600 font-semibold">
                          كل {isSeries ? 'سلسلة' : 'نسخة'} لازم فيها كتابين على الأقل. كمّلها من التبويب التاني قبل الحفظ.
                        </div>
                      )}
                    </div>
                  )}

                  {!isBundle && (
                  <div className="bg-blue-50 rounded-2xl p-4">
                    <h4 className="text-sm font-bold text-blue-800 mb-3 flex items-center gap-2">
                      <DollarSign size={15} />
                      ملخص أسعار النسخ
                    </h4>

                    <p className="text-xs text-blue-700 mb-3 leading-relaxed">
                      السعر الحقيقي للعميل يتم تحديده من تبويب <b>أنواع النسخ</b>. 
                      المعلومات الأساسية لا تستخدم كسعر شراء مباشر حتى لا يحدث تكرار أو لخبطة بين النسخة الورقية والرقمية.
                    </p>

                    <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                      <div className="bg-white rounded-xl p-3">
                        <p className="text-xs text-gray-500 mb-1">عدد النسخ</p>
                        <p className="text-lg font-bold text-gray-800">{variants.length}</p>
                      </div>

                      <div className="bg-white rounded-xl p-3">
                        <p className="text-xs text-gray-500 mb-1">أقل سعر</p>
                        <p className="text-lg font-bold text-blue-700">
                          {variantSummary.minPrice ? `${variantSummary.minPrice.toLocaleString()} ${currencySymbol}` : '—'}
                        </p>
                      </div>

                      <div className="bg-white rounded-xl p-3">
                        <p className="text-xs text-gray-500 mb-1">أعلى سعر</p>
                        <p className="text-lg font-bold text-blue-700">
                          {variantSummary.maxPrice ? `${variantSummary.maxPrice.toLocaleString()} ${currencySymbol}` : '—'}
                        </p>
                      </div>

                      <div className="bg-white rounded-xl p-3">
                        <p className="text-xs text-gray-500 mb-1">أقل ربح</p>
                        <p className={`text-lg font-bold ${variantSummary.minProfit >= 0 ? 'text-green-600' : 'text-red-500'}`}>
                          {variantSummary.minPrice ? `${variantSummary.minProfit.toLocaleString()} ${currencySymbol}` : '—'}
                        </p>
                      </div>
                    </div>

                    {variants.length === 0 && (
                      <div className="mt-3 bg-red-50 border border-red-100 rounded-xl p-3 text-xs text-red-600 font-semibold">
                        يجب إضافة نسخة واحدة على الأقل من تبويب أنواع النسخ قبل حفظ الكتاب.
                      </div>
                    )}
                  </div>
                  )}
                </div>
              )}

              {activeTab === 'variants' && isBundle && activeBundle && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-bold text-gray-700">{isSeries ? 'كتب السلسلة وسعرها' : 'نسخ المجموعة'} <span className="text-red-500">*</span></p>
                      <p className="text-xs text-gray-400">
                        {isSeries
                          ? 'السلسلة ليها نسخة إلكترونية واحدة: كتبها وسعرها ومعرّف المتجر.'
                          : 'كل نسخة ليها كتبها وسعرها، ومخزونها بيتحسب من مخزون كتبها.'}
                      </p>
                    </div>
                    {!isSeries && (
                      <button onClick={addBundleVariant} className="btn-primary text-sm flex items-center gap-1.5 flex-shrink-0">
                        <Plus size={14} />
                        إضافة نسخة
                      </button>
                    )}
                  </div>

                  {bundleVariants.length > 1 && (
                    <div className="flex gap-2 flex-wrap" role="tablist">
                      {bundleVariants.map((bv) => {
                        const on = bv._key === activeBundle._key;
                        const s = bundleSummaries.get(bv._key);
                        return (
                          <button
                            key={bv._key}
                            type="button"
                            role="tab"
                            aria-selected={on}
                            onClick={() => setActiveBundleKey(bv._key)}
                            className={`px-4 py-2 rounded-xl text-sm font-semibold transition-colors flex items-center gap-2 ${
                              on ? 'bg-blue-700 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                            }`}
                          >
                            {bv.variant_name || 'بدون اسم'}
                            <span className={`text-xs ${on ? 'text-blue-100' : 'text-gray-400'}`}>
                              {bv.items.length.toLocaleString('ar-EG')} كتب{isSeries ? '' : ` · متاح ${(s?.available ?? 0).toLocaleString('ar-EG')}`}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <div className="bg-gray-50 rounded-2xl p-4 border border-gray-100 space-y-4">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-semibold text-gray-500">اسم النسخة</span>
                        {isSeries ? (
                          <span className="px-3 py-1.5 rounded-lg bg-white border border-gray-200 text-sm font-semibold text-gray-700">{DIGITAL_BUNDLE_VARIANT_NAME}</span>
                        ) : (
                          <VariantNameField
                            value={activeBundle.variant_name}
                            presets={BUNDLE_VARIANT_NAMES}
                            onChange={(name) => updateBundleVariant(activeBundle._key, { variant_name: name })}
                          />
                        )}
                      </div>
                      {bundleVariants.length > 1 && (
                        <button
                          onClick={() => removeBundleVariant(activeBundle._key)}
                          className="p-1.5 rounded-lg hover:bg-red-100 text-red-500 flex items-center gap-1 text-xs font-semibold"
                          title="حذف النسخة"
                        >
                          <X size={14} /> حذف النسخة
                        </button>
                      )}
                    </div>

                    <BundleComposer
                      key={activeBundle._key}
                      options={componentOptions}
                      items={activeBundle.items}
                      onItemsChange={(items) => updateBundleVariant(activeBundle._key, { items })}
                      price={bundlePriceOf(activeBundle)}
                      onPriceChange={(value) => updateBundleVariant(activeBundle._key, { price: value, priceTouched: true })}
                      onResetPrice={() => updateBundleVariant(activeBundle._key, { priceTouched: false })}
                      currencySymbol={currencySymbol}
                      kind={bundleKind}
                      iapProductId={activeBundle.iap_product_id}
                      onIapProductIdChange={(value) => updateBundleVariant(activeBundle._key, { iap_product_id: value })}
                    />
                  </div>
                </div>
              )}

              {activeTab === 'variants' && !isBundle && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-bold text-gray-700">نسخ الكتاب <span className="text-red-500">*</span></p>
                      <p className="text-xs text-gray-400">
                        كل نسخة لها سعرها وخصمها ومخزونها. لا يمكن حفظ كتاب بدون نسخة واحدة على الأقل.
                      </p>
                    </div>
                    <button
                      onClick={() => setVariants((v) => [...v, emptyVariant()])}
                      className="btn-primary text-sm flex items-center gap-1.5"
                    >
                      <Plus size={14} />
                      إضافة نسخة
                    </button>
                  </div>

                  {variants.length === 0 ? (
                    <div className="text-center py-10 bg-red-50 border border-red-100 rounded-2xl">
                      <Package size={32} className="text-red-300 mx-auto mb-2" />
                      <p className="text-sm text-red-600 font-semibold">يجب إضافة نسخة واحدة على الأقل</p>
                      <p className="text-xs text-red-400 mt-1">
                        مثال: إلكتروني / رقمي أو ورق عادي / مادي
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {variants.map((v, idx) => {
                        const basePrice = toNumber(v.base_price);
                        const salePrice = getVariantSalePrice(v);
                        const costPrice = toNumber(v.cost_price);
                        const discountPercent =
                          basePrice > 0 && salePrice > 0 && salePrice < basePrice
                            ? Math.round(((basePrice - salePrice) / basePrice) * 100)
                            : 0;
                        const variantProfit = salePrice - costPrice;

                        return (
                          <div key={v._key} className="bg-gray-50 rounded-2xl p-4 border border-gray-100">
                            <div className="flex items-center justify-between mb-3">
                              <div className="flex gap-2 flex-wrap">
                                <VariantNameField
                                  value={v.variant_name}
                                  presets={VARIANT_NAMES}
                                  onChange={(name) =>
                                    setVariants((prev) =>
                                      prev.map((x, i) => (i === idx ? { ...x, variant_name: name } : x))
                                    )
                                  }
                                />

                                <select
                                  value={v.variant_type}
                                  onChange={(e) =>
                                    setVariants((prev) =>
                                      prev.map((x, i) =>
                                        i === idx
                                          ? { ...x, variant_type: e.target.value as 'مادي' | 'رقمي' }
                                          : x
                                      )
                                    )
                                  }
                                  className="input-field text-sm py-1.5 h-auto w-28"
                                >
                                  <option value="مادي">مادي</option>
                                  <option value="رقمي">رقمي</option>
                                </select>

                                <span className={`text-xs px-2.5 py-1 rounded-full font-semibold ${
                                  v.variant_type === 'رقمي'
                                    ? 'bg-purple-100 text-purple-700'
                                    : 'bg-blue-100 text-blue-700'
                                }`}>
                                  {v.variant_type === 'رقمي' ? 'غير محدود المخزون' : 'له مخزون منفصل'}
                                </span>
                              </div>

                              <button
                                onClick={() => void requestRemoveVariant(v)}
                                className="p-1.5 rounded-lg hover:bg-red-100 text-red-500"
                                title="حذف النسخة"
                              >
                                <X size={14} />
                              </button>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                              <div>
                                <label className="text-xs text-gray-500 block mb-1">
                                  سعر التكلفة ({currencySymbol})
                                </label>
                                <input
                                  type="number"
                                  value={v.cost_price}
                                  onChange={(e) =>
                                    setVariants((prev) =>
                                      prev.map((x, i) => (i === idx ? { ...x, cost_price: e.target.value } : x))
                                    )
                                  }
                                  className="input-field text-sm py-1.5 h-auto"
                                  placeholder="0.00"
                                />
                              </div>

                              <div>
                                <label className="text-xs text-gray-500 block mb-1">
                                  السعر الأساسي قبل الخصم ({currencySymbol})
                                </label>
                                <input
                                  type="number"
                                  value={v.base_price}
                                  onChange={(e) =>
                                    setVariants((prev) =>
                                      prev.map((x, i) => {
                                        if (i !== idx) return x;
                                        const nextBase = e.target.value;
                                        return {
                                          ...x,
                                          base_price: nextBase,
                                          sale_price: x.sale_price || nextBase,
                                        };
                                      })
                                    )
                                  }
                                  className="input-field text-sm py-1.5 h-auto"
                                  placeholder="0.00"
                                />
                              </div>

                              <div>
                                <label className="text-xs text-gray-500 block mb-1">
                                  سعر البيع بعد الخصم ({currencySymbol})
                                </label>
                                <input
                                  type="number"
                                  value={v.sale_price}
                                  onChange={(e) =>
                                    setVariants((prev) =>
                                      prev.map((x, i) => (i === idx ? { ...x, sale_price: e.target.value } : x))
                                    )
                                  }
                                  className="input-field text-sm py-1.5 h-auto"
                                  placeholder="0.00"
                                />
                              </div>

                              <div>
                                <label className="text-xs text-gray-500 block mb-1">SKU</label>
                                <input
                                  value={v.sku}
                                  onChange={(e) =>
                                    setVariants((prev) =>
                                      prev.map((x, i) => (i === idx ? { ...x, sku: e.target.value } : x))
                                    )
                                  }
                                  className="input-field text-sm py-1.5 h-auto"
                                  placeholder="BOOK-001-A"
                                />
                              </div>
                            </div>

                            {/* خصم/ربح are short read-only text, stock/threshold/weight are
                                actual number inputs that need real room to type into — equal
                                thirds left the inputs cramped to ~44px each. 1fr/1fr/2fr gives
                                the input block double the width of each stat box instead. */}
                            <div className="mt-3 grid grid-cols-1 md:grid-cols-[1fr_1fr_2fr] gap-3">
                              <div className="bg-white rounded-xl p-3">
                                <p className="text-xs text-gray-500 mb-1">خصم النسخة</p>
                                <p className="text-sm font-bold text-amber-600">
                                  {discountPercent > 0 ? `${discountPercent}%` : 'لا يوجد خصم'}
                                </p>
                                {discountPercent > 0 && (
                                  <label className="mt-2 block text-[11px] text-gray-500">
                                    الخصم على
                                    <select
                                      value={v.sale_channel}
                                      onChange={(e) =>
                                        setVariants((prev) =>
                                          prev.map((x, i) => (i === idx ? { ...x, sale_channel: e.target.value as SaleChannel } : x))
                                        )
                                      }
                                      className="input-field text-xs py-1 h-auto mt-1"
                                      aria-label={`الخصم على أي قناة للنسخة ${v.variant_name}`}
                                    >
                                      {(Object.keys(SALE_CHANNEL_LABELS) as SaleChannel[]).map((c) => (
                                        <option key={c} value={c}>{SALE_CHANNEL_LABELS[c]}</option>
                                      ))}
                                    </select>
                                    {v.sale_channel !== 'all' && (
                                      <span className="block mt-1 text-[10px] text-gray-400">
                                        {v.sale_channel === 'web' ? 'التطبيق' : 'الموقع'} هيبيع بالسعر الأساسي.
                                      </span>
                                    )}
                                  </label>
                                )}
                              </div>

                              <div className="bg-white rounded-xl p-3">
                                <p className="text-xs text-gray-500 mb-1">ربح النسخة</p>
                                <p className={`text-sm font-bold ${variantProfit >= 0 ? 'text-green-600' : 'text-red-500'}`}>
                                  {salePrice > 0 ? `${variantProfit.toLocaleString()} ${currencySymbol}` : '—'}
                                </p>
                              </div>

                              {v.variant_type === 'مادي' ? (
                                // .input-field's shared px-4 (16px each side) is meant for
                                // full-width inputs — inside this 3-column grid each box is
                                // only ~40-50px wide, so 32px of padding ate almost the entire
                                // field and typed digits rendered invisibly clipped. px-1.5
                                // (added *after* input-field so the utility wins the cascade)
                                // fixes it without touching input-field itself, which is used
                                // at full width everywhere else in this form.
                                <div className="grid grid-cols-3 gap-2">
                                  <div className="bg-white rounded-xl p-3">
                                    <label className="text-xs text-gray-500 block mb-1">المخزون</label>
                                    <input
                                      type="number"
                                      value={v.stock}
                                      onChange={(e) =>
                                        setVariants((prev) =>
                                          prev.map((x, i) => (i === idx ? { ...x, stock: e.target.value } : x))
                                        )
                                      }
                                      className="input-field text-sm py-1.5 h-auto px-2 text-center"
                                      placeholder="0"
                                    />
                                  </div>

                                  <div className="bg-white rounded-xl p-3">
                                    <label className="text-xs text-gray-500 block mb-1">حد التنبيه</label>
                                    <input
                                      type="number"
                                      value={v.min_stock}
                                      onChange={(e) =>
                                        setVariants((prev) =>
                                          prev.map((x, i) => (i === idx ? { ...x, min_stock: e.target.value } : x))
                                        )
                                      }
                                      className="input-field text-sm py-1.5 h-auto px-2 text-center"
                                      placeholder="5"
                                    />
                                  </div>

                                  <div className="bg-white rounded-xl p-3">
                                    <label className="text-xs text-gray-500 block mb-1" title="هذا الوزن بالكيلوجرام وهو اللي يحدد سعر الشحن الفعلي حسب المحافظة (أسعار الشحن). أمثلة: 0.08 = 80 جرام، 0.8 = 800 جرام — انتبه لعدد الأصفار عند التحويل من جرام. عدد الخانات العشرية نفسه لا يهم: 0.8 و0.80 نفس القيمة بالظبط.">
                                      الوزن (كجم)
                                    </label>
                                    <input
                                      type="number"
                                      min="0"
                                      step="any"
                                      value={v.weight_kg}
                                      onChange={(e) =>
                                        setVariants((prev) =>
                                          prev.map((x, i) => (i === idx ? { ...x, weight_kg: e.target.value } : x))
                                        )
                                      }
                                      className="input-field text-sm py-1.5 h-auto px-2 text-center"
                                      placeholder="0.3"
                                      title="هذا الوزن بالكيلوجرام وهو اللي يحدد سعر الشحن الفعلي حسب المحافظة (أسعار الشحن). أمثلة: 0.08 = 80 جرام، 0.8 = 800 جرام — انتبه لعدد الأصفار عند التحويل من جرام. عدد الخانات العشرية نفسه لا يهم: 0.8 و0.80 نفس القيمة بالظبط."
                                    />
                                  </div>
                                </div>
                              ) : (
                                <div className="bg-purple-50 rounded-xl p-3 border border-purple-100">
                                  <p className="text-xs font-semibold text-purple-700">
                                    نسخة رقمية — تظهر في المخزون كـ غير محدود
                                  </p>
                                  <p className="text-xs text-purple-500 mt-1">
                                    لا يتم خصم كمية فعلية منها.
                                  </p>
                                </div>
                              )}
                            </div>

                            {v.variant_type === 'رقمي' && (
                              <div className="mt-3 p-3 bg-purple-50 rounded-xl border border-purple-100">
                                <p className="text-xs font-semibold text-purple-700 mb-2 flex items-center gap-1.5">
                                  <FileText size={13} />
                                  ملف الكتاب الرقمي (PDF / EPUB)
                                </p>

                                {/* Unambiguous status line — is there a file at all, and what is
                                    it? The upload button below used to be the only indicator, and
                                    for an already-uploaded file it just said generic "رفع ملف" with
                                    no name, size, or format shown anywhere. */}
                                {ebookUploadProgress === null && ebookPreparing === null && (
                                  <div className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs mb-2.5 ${
                                    ebookFile || ebookPath ? 'bg-white border border-purple-200 text-purple-800' : 'bg-gray-100 text-gray-500'
                                  }`}>
                                    {ebookFile || ebookPath ? <FileText size={14} className="text-purple-500 flex-shrink-0" /> : <AlertCircle size={14} className="flex-shrink-0" />}
                                    {ebookFile ? (
                                      <span className="truncate font-mono">
                                        {ebookFile.name} <span className="text-purple-400">— {(ebookFile.size / (1024 * 1024)).toFixed(2)} م.ب{ebookShrunkFrom !== null && ` (اتضغط من ${megabytes(ebookShrunkFrom)} م.ب)`} — لسه مش متحفظ، دوس "حفظ التعديلات"</span>
                                      </span>
                                    ) : ebookPath ? (
                                      <span className="truncate font-mono">
                                        {ebookOriginalFilename || ebookPath.split('/').pop()}
                                        {ebookFormat && <span className="text-purple-400"> — {ebookFormat}</span>}
                                        {ebookSizeMb != null && <span className="text-purple-400"> — {ebookSizeMb} م.ب</span>}
                                      </span>
                                    ) : (
                                      <span>لا يوجد ملف مرفوع — الكتاب لن يظهر متاحًا للبيع للعملاء بدونه</span>
                                    )}
                                  </div>
                                )}

                                <div className="flex items-center gap-3 flex-wrap">
                                  <button
                                    type="button"
                                    onClick={() => ebookInputRef.current?.click()}
                                    disabled={ebookUploadProgress !== null || ebookPreparing !== null}
                                    className="flex items-center gap-2 px-4 py-2 bg-white border border-purple-200 rounded-xl text-sm text-purple-700 hover:bg-purple-50 transition-colors disabled:opacity-50"
                                  >
                                    <Upload size={14} />
                                    {ebookFile ? ebookFile.name : ebookPath ? 'رفع ملف بديل' : 'رفع ملف'}
                                  </button>

                                  {ebookFile && (
                                    <button
                                      type="button"
                                      onClick={handlePreviewLocalEbook}
                                      className="flex items-center gap-1.5 px-3 py-2 text-xs text-purple-600 hover:text-purple-800 hover:bg-purple-100 rounded-lg transition-colors"
                                      title="معاينة الملف قبل الرفع"
                                    >
                                      <Eye size={13} /> معاينة
                                    </button>
                                  )}

                                  {!ebookFile && ebookPath && (
                                    <button
                                      type="button"
                                      onClick={handlePreviewUploadedEbook}
                                      disabled={ebookPreviewLoading}
                                      className="flex items-center gap-1.5 px-3 py-2 text-xs text-purple-600 hover:text-purple-800 hover:bg-purple-100 rounded-lg transition-colors disabled:opacity-50"
                                      title="معاينة الملف المرفوع قبل التحميل"
                                    >
                                      {ebookPreviewLoading ? <Loader2 size={13} className="animate-spin" /> : <Eye size={13} />}
                                      معاينة
                                    </button>
                                  )}
                                </div>

                                {ebookPreparing !== null && (
                                  <div className="mt-2.5 rounded-lg border border-purple-200 bg-white p-3" role="status" data-testid="ebook-shrinking">
                                    <div className="flex items-center justify-between gap-3 text-xs text-purple-700">
                                      <span className="flex items-center gap-2">
                                        <Loader2 size={13} className="animate-spin flex-shrink-0" />
                                        {describeProgress(ebookPreparing)}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => ebookAbortRef.current?.abort()}
                                        className="text-purple-500 hover:text-purple-800 underline"
                                      >
                                        إلغاء
                                      </button>
                                    </div>
                                    <p className="mt-1.5 text-[11px] text-gray-500">
                                      الملف أكبر من 50 م.ب، فبيتضغط تلقائيًا من غير ما شكل الصفحات يتأثر. ممكن ياخد دقيقة أو أكتر.
                                    </p>
                                  </div>
                                )}

                                {ebookUploadProgress !== null && (
                                  <div className="mt-2.5">
                                    <div className="flex items-center justify-between text-[11px] text-purple-600 font-mono mb-1">
                                      <span>جارٍ رفع الملف...</span>
                                      <span>{ebookUploadProgress}٪</span>
                                    </div>
                                    <div className="h-1.5 w-full bg-purple-100 rounded-full overflow-hidden">
                                      <div
                                        className="h-full bg-purple-500 rounded-full transition-all duration-200 ease-out"
                                        style={{ width: `${ebookUploadProgress}%` }}
                                      />
                                    </div>
                                  </div>
                                )}

                                <div className="flex gap-3 text-xs text-purple-600 mt-2 flex-wrap">
                                  <span>✓ يباع مرة واحدة لكل عميل</span>
                                  <span>✓ رابط تحميل مؤقت (24 ساعة)</span>
                                  <span>✓ حماية بعلامة مائية</span>
                                </div>
                              </div>
                            )}

                            {v.variant_type === 'رقمي' && (() => {
                              const iapError = iapProductIdError(v.iap_product_id);
                              return (
                                <div className="mt-3 p-3 bg-purple-50 rounded-xl border border-purple-100">
                                  <label
                                    htmlFor={`iap-${v._key}`}
                                    className="text-xs font-semibold text-purple-700 mb-2 flex items-center gap-1.5"
                                  >
                                    <Tag size={13} />
                                    معرّف المنتج في App Store وGoogle Play وAppGallery
                                  </label>
                                  <input
                                    id={`iap-${v._key}`}
                                    value={v.iap_product_id}
                                    onChange={(e) =>
                                      setVariants((prev) =>
                                        prev.map((x, i) => (i === idx ? { ...x, iap_product_id: e.target.value } : x))
                                      )
                                    }
                                    onBlur={(e) => {
                                      const trimmed = e.target.value.trim();
                                      if (trimmed !== e.target.value) {
                                        setVariants((prev) =>
                                          prev.map((x, i) => (i === idx ? { ...x, iap_product_id: trimmed } : x))
                                        );
                                      }
                                    }}
                                    dir="ltr"
                                    autoCapitalize="none"
                                    autoCorrect="off"
                                    spellCheck={false}
                                    className={`input-field text-sm py-1.5 h-auto text-left font-mono ${
                                      iapError ? 'border-red-300 focus:border-red-400' : ''
                                    }`}
                                    placeholder="com.daralfath.store.book_name"
                                    aria-invalid={iapError ? true : undefined}
                                  />
                                  {iapError ? (
                                    <p className="text-xs text-red-600 mt-1.5" role="alert">{iapError}</p>
                                  ) : null}
                                  <p className="text-xs text-purple-600 mt-1.5">
                                    اتركه فارغًا لإخفاء زر الشراء داخل التطبيق. لازم يكون مطابقًا تمامًا للمعرّف في Play Console / App Store Connect.
                                  </p>
                                  <p className="text-[11px] text-purple-500 mt-1">
                                    السعر اللي العميل بيدفعه داخل التطبيق هو سعر المتجر (Google/Apple) ولازم يساوي سعر البيع هنا.
                                  </p>
                                </div>
                              );
                            })()}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'media' && (
                <div className="space-y-5">
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-2">
                      صورة الغلاف الرئيسية
                    </label>

                    <div className="flex gap-4 items-start">
                      <div
                        className={`w-24 h-32 rounded-xl overflow-hidden bg-gray-100 flex items-center justify-center flex-shrink-0 border-2 cursor-pointer transition-colors ${
                          coverDragOver ? 'border-blue-400 border-dashed bg-blue-50/50' : 'border-gray-200'
                        }`}
                        onClick={() => coverInputRef.current?.click()}
                        onDragOver={(e) => {
                          e.preventDefault();
                          setCoverDragOver(true);
                        }}
                        onDragLeave={() => setCoverDragOver(false)}
                        onDrop={handleCoverDrop}
                        title="اضغط أو اسحب صورة هنا"
                      >
                        {coverPreview || form.cover_url ? (
                          <img
                            src={coverPreview || form.cover_url}
                            alt="غلاف"
                            className="w-full h-full object-cover pointer-events-none"
                            onError={(e) => {
                              (e.target as HTMLImageElement).style.display = 'none';
                            }}
                          />
                        ) : (
                          <BookOpen size={24} className="text-gray-300 pointer-events-none" />
                        )}
                      </div>

                      <div className="flex-1 space-y-3">
                        <button
                          type="button"
                          onClick={() => coverInputRef.current?.click()}
                          className="flex items-center gap-2 px-4 py-2.5 bg-blue-50 border border-blue-200 rounded-xl text-sm text-blue-700 hover:bg-blue-100 transition-colors w-full justify-center"
                        >
                          <Upload size={15} />
                          {coverFile ? `تم اختيار: ${coverFile.name}` : 'رفع صورة الغلاف'}
                        </button>

                        <div>
                          <label className="block text-xs font-semibold text-gray-500 mb-1">
                            أو أدخل رابط الصورة
                          </label>
                          <input
                            value={form.cover_url}
                            onChange={(e) => setForm((f) => ({ ...f, cover_url: e.target.value }))}
                            className="input-field text-sm py-2 h-auto"
                            placeholder="https://..."
                            dir="ltr"
                          />
                        </div>

                        <p className="text-xs text-gray-400">JPG، PNG، WEBP — حتى 5MB، أو اسحب الصورة على المربع</p>
                      </div>
                    </div>
                  </div>

                  {editProduct ? (
                    <div>
                      <div className="flex items-center gap-2 mb-3">
                        <ImageIcon size={15} className="text-gray-600" />
                        <label className="text-sm font-semibold text-gray-700">معرض صور المنتج</label>
                        <span className="text-xs text-gray-400">(يمكن رفع أكثر من صورة)</span>
                      </div>

                      <ImageGallery
                        productId={editProduct.id}
                        coverUrl={coverPreview || form.cover_url}
                        editions={(editProduct.product_variants ?? []).map((v) => ({ id: v.id, name: v.variant_name || 'نسخة' }))}
                        onNewCoverUrl={(url) => {
                          // Choosing a photo as the main image replaces a cover picked but not saved yet.
                          setForm((f) => ({ ...f, cover_url: url }));
                          setCoverFile(null);
                          setCoverPreview('');
                        }}
                      />
                    </div>
                  ) : (
                    <div>
                      <div className="flex items-center gap-2 mb-3">
                        <ImageIcon size={15} className="text-gray-600" />
                        <label className="text-sm font-semibold text-gray-700">معرض صور المنتج</label>
                        <span className="text-xs text-gray-400">(يمكن رفع أكثر من صورة)</span>
                      </div>

                      <PendingImagesPicker images={pendingImages} onChange={setPendingImages} />
                    </div>
                  )}

                  {!isBundle && (
                    <div className="bg-purple-50 rounded-2xl p-4 flex items-start gap-3">
                      <FileText size={16} className="text-purple-600 flex-shrink-0 mt-0.5" />
                      <div>
                        <p className="text-sm font-semibold text-purple-800">ملفات الكتب الرقمية</p>
                        <p className="text-xs text-purple-600 mt-0.5">
                          يتم رفع ملفات PDF/EPUB من تبويب "أنواع النسخ" عند اختيار نوع "رقمي".
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between px-6 py-4 border-t border-gray-100 bg-gray-50/50 rounded-b-3xl">
              <button onClick={() => setShowModal(false)} className="btn-secondary">
                إلغاء
              </button>

              <button
                onClick={handleSave}
                disabled={isBusy}
                className="btn-primary flex items-center gap-2 disabled:opacity-60 relative overflow-hidden"
              >
                {/* Same 0-100% number as the inline bar above, but on the
                    one element that's always on screen no matter where the
                    modal is scrolled to when "حفظ التعديلات" gets clicked —
                    the inline bar lives inside the scrollable "أنواع
                    النسخ" tab content, so it's easy to click save from
                    further down and never see it move. */}
                {ebookUploadProgress !== null && (
                  <span
                    className="absolute inset-y-0 right-0 bg-white/20 transition-all duration-200 ease-out"
                    style={{ width: `${ebookUploadProgress}%` }}
                  />
                )}
                <span className="relative flex items-center gap-2">
                  {isBusy ? (
                    <Loader2 size={15} className="animate-spin" />
                  ) : editProduct ? (
                    <Edit size={15} />
                  ) : (
                    <Plus size={15} />
                  )}
                  {ebookUploadProgress !== null
                    ? `جارٍ رفع الملف... ${ebookUploadProgress}٪`
                    : ebookPreparing !== null
                    ? 'جارٍ ضغط الملف...'
                    : isBusy
                    ? 'جارٍ الحفظ...'
                    : editProduct
                    ? 'حفظ التعديلات'
                    : isBundle
                    ? 'إضافة المجموعة'
                    : 'إضافة الكتاب'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      <input
        ref={coverInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleCoverSelect}
      />
      <input
        ref={ebookInputRef}
        type="file"
        accept=".pdf,.epub,.mobi"
        className="hidden"
        onChange={handleEbookSelect}
      />
      <RemoveVariantDialog
        prompt={removeVariantPrompt}
        onConfirm={(key) => {
          removeVariantByKey(key);
          setRemoveVariantPrompt(null);
        }}
        onCancel={() => setRemoveVariantPrompt(null)}
      />
      <BundlePriceShiftDialog
        bookTitle={shiftPrompt?.bookTitle ?? ''}
        rows={shiftPrompt?.rows ?? []}
        currencySymbol={currencySymbol}
        onApply={(rows) => answerBundleShift({ kind: 'apply', rows })}
        onKeep={() => answerBundleShift({ kind: 'keep' })}
        onCancel={() => answerBundleShift({ kind: 'cancel' })}
      />
      <HideBookDialog
        bookTitle={hidePrompt?.product.title ?? ''}
        plan={hidePrompt?.plan ?? { bundles: [] }}
        onCancel={() => setHidePrompt(null)}
        onHideBookOnly={() => {
          if (hidePrompt) toggleMutation.mutate({ id: hidePrompt.product.id, is_active: false, title: hidePrompt.product.title });
          setHidePrompt(null);
        }}
        onHideFromBundlesToo={() => {
          if (hidePrompt) toggleMutation.mutate({ id: hidePrompt.product.id, is_active: false, plan: hidePrompt.plan, title: hidePrompt.product.title });
          setHidePrompt(null);
        }}
      />
    </Layout>
  );
}

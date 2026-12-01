import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/lib/supabase';
import { useCountry } from '@/contexts/CountryContext';
import {
  offerError, offerPayload, type DiscountOffer, type OfferForm, type OfferKind, type PreviewRow,
} from '@/lib/discountOffers';

const KEY = ['discount-offers'];

type OfferRow = Omit<DiscountOffer, 'targets' | 'value'> & {
  value: number | string | null;
  discount_offer_targets: { product_id: string | null; node_id: string | null }[] | null;
};

/** Every offer with what it covers (newest first). The tables only exist once the offers migration is applied. */
export function useDiscountOffers() {
  const { selectedCountry } = useCountry();
  return useQuery({
    queryKey: [...KEY, selectedCountry?.id ?? 'all'],
    queryFn: async (): Promise<DiscountOffer[]> => {
      let q = supabase
        .from('discount_offers')
        .select('*, discount_offer_targets(product_id, node_id)')
        .order('created_at', { ascending: false });
      // this country's offers and the ones for every country (a null country), like the coupons
      if (selectedCountry?.id) q = q.or(`country_id.eq.${selectedCountry.id},country_id.is.null`);
      const { data, error } = await q;
      if (error) throw new Error(error.message);
      return ((data ?? []) as OfferRow[]).map(({ discount_offer_targets, ...o }) => ({
        ...o,
        value: o.value == null ? null : Number(o.value),
        targets: discount_offer_targets ?? [],
      }));
    },
    retry: false,
  });
}

export function useSaveOffer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (form: OfferForm) => {
      const { data, error } = await supabase.rpc('save_discount_offer', offerPayload(form));
      if (error) throw new Error(error.message);
      return data as string;
    },
    onSuccess: (_id, form) => {
      qc.invalidateQueries({ queryKey: KEY });
      toast.success(form.id ? 'تم تحديث العرض' : 'تم حفظ العرض');
    },
    onError: (e: Error) => toast.error(offerError(e.message)),
  });
}

export function useToggleOffer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, is_active }: { id: string; is_active: boolean }) => {
      const { error } = await supabase.from('discount_offers').update({ is_active }).eq('id', id);
      if (error) throw new Error(error.message);
    },
    onSuccess: (_d, v) => {
      qc.invalidateQueries({ queryKey: KEY });
      toast.success(v.is_active ? 'تم تشغيل العرض' : 'تم إيقاف العرض');
    },
    onError: (e: Error) => toast.error(offerError(e.message)),
  });
}

export function useDeleteOffer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('discount_offers').delete().eq('id', id);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: KEY });
      toast.success('تم حذف العرض');
    },
    onError: (e: Error) => toast.error(offerError(e.message)),
  });
}

export interface PreviewArgs {
  kind: OfferKind;
  value: number | null;
  productIds: string[];
  nodeIds: string[];
  includeDigital: boolean;
}

/** The books a draft covers and the price each would have, worked out by the database with the same arithmetic the shop uses. */
export function useOfferPreview(args: PreviewArgs | null) {
  return useQuery({
    queryKey: ['discount-offer-preview', args],
    enabled: !!args,
    placeholderData: keepPreviousData,
    retry: false,
    queryFn: async (): Promise<PreviewRow[]> => {
      const a = args as PreviewArgs;
      const { data, error } = await supabase.rpc('offer_preview', {
        p_kind: a.kind,
        p_value: a.value,
        p_product_ids: a.productIds,
        p_node_ids: a.nodeIds,
        p_include_digital: a.includeDigital,
      });
      if (error) throw new Error(error.message);
      return (data ?? []) as PreviewRow[];
    },
  });
}

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/lib/supabase';
import { ranksFromRows, ranksOfOrder } from '@/lib/bookOrder';

export const BOOK_ORDER_KEY = ['book-display-order'] as const;

/** The saved «ترتيب الكتب»: book id → number (empty while no book is numbered). Throws when the table cannot be read, so the page can say so. */
export function useBookOrder() {
  return useQuery({
    queryKey: BOOK_ORDER_KEY,
    queryFn: async () => {
      const { data, error } = await supabase.from('book_display_order').select('product_id, display_rank').limit(5000);
      if (error) throw new Error(error.message);
      return ranksFromRows(data);
    },
  });
}

/** What to tell the owner when saving the order failed. */
export function friendlyOrderError(message: string): string {
  if (/not allowed|42501|permission/i.test(message)) return 'مش مسموح لحسابك يحفظ ترتيب الكتب.';
  if (/unknown book/i.test(message)) return 'فيه كتاب في القائمة اتحذف. حدّث الصفحة وجرّب تاني.';
  if (/does not exist|could not find the function|schema cache/i.test(message)) return 'قاعدة البيانات لسه محتاجة تحديث «ترتيب الكتب». كلّم الدعم الفني.';
  return 'ما قدرناش نحفظ الترتيب. جرّب تاني.';
}

/** Saves the WHOLE list: the books in the order given get the numbers 1, 2, 3 ... (an empty list clears every number). */
export function useSaveBookOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (ids: string[]) => {
      const { error } = await supabase.rpc('set_book_display_order', { p_ids: ids });
      if (error) throw new Error(error.message);
      return ids.length;
    },
    onSuccess: (_count, ids) => {
      // show what was saved at once, then let the server confirm it
      qc.setQueryData(BOOK_ORDER_KEY, ranksOfOrder(ids));
      void qc.invalidateQueries({ queryKey: BOOK_ORDER_KEY });
    },
    onError: (e: Error) => toast.error(friendlyOrderError(e.message)),
  });
}

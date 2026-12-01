-- «ترتيب الكتب»: one number per book (1 = first) that orders the books wherever they are listed
-- (a section, a series, a category, the books page). Additive: a new table and one function.
-- Nothing that exists changes, and while the table is empty every list keeps the order it has now.
--
-- Read: everyone (the website and the app order their lists by it).
-- Write: only through set_book_display_order(), which takes the WHOLE list of book ids in the order
-- wanted and numbers them 1, 2, 3 ... in one statement (so two books can never share a number and a
-- half-saved list can never be seen), for staff only.

CREATE TABLE IF NOT EXISTS public.book_display_order (
  product_id   uuid    PRIMARY KEY REFERENCES public.products(id) ON DELETE CASCADE,
  display_rank integer NOT NULL CHECK (display_rank >= 1),
  CONSTRAINT book_display_order_rank_key UNIQUE (display_rank)
);

ALTER TABLE public.book_display_order ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS book_display_order_read ON public.book_display_order;
CREATE POLICY book_display_order_read ON public.book_display_order
  FOR SELECT TO anon, authenticated USING (true);

REVOKE ALL ON public.book_display_order FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.book_display_order TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.set_book_display_order(p_ids uuid[])
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  IF p_ids IS NULL THEN
    RAISE EXCEPTION 'p_ids is required' USING ERRCODE = '22023';
  END IF;
  IF coalesce(cardinality(p_ids), 0) > 5000 THEN
    RAISE EXCEPTION 'too many books' USING ERRCODE = '22023';
  END IF;
  IF (SELECT count(*) FROM unnest(p_ids) AS x) <> (SELECT count(DISTINCT x) FROM unnest(p_ids) AS x) THEN
    RAISE EXCEPTION 'a book is listed twice' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(p_ids) AS x WHERE NOT EXISTS (SELECT 1 FROM public.products p WHERE p.id = x)) THEN
    RAISE EXCEPTION 'unknown book' USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.book_display_order WHERE true;
  INSERT INTO public.book_display_order (product_id, display_rank)
    SELECT t.x, t.ord::integer FROM unnest(p_ids) WITH ORDINALITY AS t(x, ord);
  GET DIAGNOSTICS v_count = ROW_COUNT;

  -- one line in «سجل النشاط» for the whole save (a row per book would bury everything else)
  BEGIN
    INSERT INTO public.audit_logs (user_id, user_email, action, table_name, record_id, new_data)
    VALUES (auth.uid(), auth.jwt() ->> 'email', 'UPDATE', 'book_display_order', NULL, jsonb_build_object('books', v_count));
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'audit log skipped for book_display_order: %', SQLERRM;
  END;

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.set_book_display_order(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_book_display_order(uuid[]) TO authenticated;

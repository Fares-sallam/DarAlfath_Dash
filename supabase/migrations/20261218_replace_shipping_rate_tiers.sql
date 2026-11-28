-- replace_shipping_rate_tiers: sets a whole weight ladder («0 to 10 kg = 135, 10 to 20 kg = 200, ...») for one or many governorates
-- of one shipping company in a single step, so the dashboard's "add prices" panel never has to save row by row.
--
--   p_mode = 'replace'  the governorates' current tiers (active or not) are deleted and the new ladder takes their place.
--   p_mode = 'append'   the ladder is added next to the current tiers; it is refused if any new tier overlaps a current one.
--
-- Everything happens in one transaction: either the whole ladder lands for every chosen governorate or nothing changes, so a
-- governorate can never be left half-priced (which would charge the flat store-wide rate in the gap).
--
-- It checks the ladder itself (non-negative numbers, each tier ends at or after its start, tiers ascending with no overlap,
-- only the last tier may have no upper limit, 1 to 30 tiers) and runs as the caller, so the existing admin-only policy on
-- shipping_rates (isadmin_full_shipping_rates) still decides who may write. Purely additive: a new function, no table changes.
-- The price lookup at checkout (create-storefront-order, initiate-paymob-payment, the website and the app) is untouched.

CREATE OR REPLACE FUNCTION public.replace_shipping_rate_tiers(
  p_company_id uuid,
  p_governorates text[],
  p_tiers jsonb,
  p_mode text DEFAULT 'replace'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_govs      text[];
  v_count     integer;
  v_deleted   integer := 0;
  v_inserted  integer := 0;
  v_clash     text;
  t           record;
  v_from      numeric[] := ARRAY[]::numeric[];
  v_to        numeric[] := ARRAY[]::numeric[];
  v_price     numeric[] := ARRAY[]::numeric[];
  v_prev_to   numeric;
  v_prev_open boolean := false;
  v_first     boolean := true;
BEGIN
  IF p_mode IS NULL OR p_mode NOT IN ('replace', 'append') THEN
    RAISE EXCEPTION 'نوع التطبيق غير معروف';
  END IF;

  IF p_company_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.shipping_companies WHERE id = p_company_id) THEN
    RAISE EXCEPTION 'شركة الشحن غير موجودة';
  END IF;

  SELECT coalesce(array_agg(DISTINCT btrim(g)) FILTER (WHERE btrim(g) <> ''), ARRAY[]::text[])
    INTO v_govs
    FROM unnest(coalesce(p_governorates, ARRAY[]::text[])) AS g;
  IF coalesce(array_length(v_govs, 1), 0) = 0 THEN
    RAISE EXCEPTION 'اختر محافظة واحدة على الأقل';
  END IF;
  IF array_length(v_govs, 1) > 60 THEN
    RAISE EXCEPTION 'عدد المحافظات كبير زيادة عن اللازم';
  END IF;

  IF p_tiers IS NULL OR jsonb_typeof(p_tiers) <> 'array' THEN
    RAISE EXCEPTION 'الشرائح غير صالحة';
  END IF;
  v_count := jsonb_array_length(p_tiers);
  IF v_count < 1 OR v_count > 30 THEN
    RAISE EXCEPTION 'عدد الشرائح لازم يكون من 1 إلى 30';
  END IF;

  -- walk the ladder in the order it was given, rounded to a thousandth of a kilo
  FOR t IN
    SELECT ord::integer AS ord,
           round((e->>'from')::numeric, 3) AS w_from,
           CASE WHEN e->'to' IS NULL OR jsonb_typeof(e->'to') = 'null' THEN NULL ELSE round((e->>'to')::numeric, 3) END AS w_to,
           round((e->>'price')::numeric, 2) AS price
      FROM jsonb_array_elements(p_tiers) WITH ORDINALITY AS x(e, ord)
     ORDER BY ord
  LOOP
    IF t.w_from IS NULL OR t.price IS NULL OR t.w_from < 0 OR t.price < 0 OR t.w_from > 100000 OR t.price > 1000000 THEN
      RAISE EXCEPTION 'الشريحة % فيها رقم غير صالح', t.ord;
    END IF;
    IF t.w_to IS NOT NULL AND t.w_to < t.w_from THEN
      RAISE EXCEPTION 'الشريحة %: الوزن (إلى) لازم يكون أكبر من (من)', t.ord;
    END IF;
    IF NOT v_first THEN
      IF v_prev_open THEN
        RAISE EXCEPTION 'مفيش شريحة بعد شريحة «بدون حد»';
      END IF;
      IF t.w_from <= v_prev_to THEN
        RAISE EXCEPTION 'الشريحة % بتتداخل مع اللي قبلها', t.ord;
      END IF;
    END IF;
    v_prev_open := t.w_to IS NULL;
    v_prev_to := t.w_to;
    v_first := false;
    v_from := v_from || t.w_from;
    v_to := v_to || t.w_to;
    v_price := v_price || t.price;
  END LOOP;

  IF p_mode = 'replace' THEN
    DELETE FROM public.shipping_rates
     WHERE shipping_company_id = p_company_id AND governorate = ANY (v_govs);
    GET DIAGNOSTICS v_deleted = ROW_COUNT;
  ELSE
    SELECT r.governorate INTO v_clash
      FROM public.shipping_rates r
      JOIN unnest(v_from, v_to) AS n(w_from, w_to)
        ON n.w_from <= coalesce(r.weight_to_kg, 'Infinity'::numeric)
       AND r.weight_from_kg <= coalesce(n.w_to, 'Infinity'::numeric)
     WHERE r.shipping_company_id = p_company_id AND r.governorate = ANY (v_govs)
     LIMIT 1;
    IF v_clash IS NOT NULL THEN
      RAISE EXCEPTION 'الشرائح الجديدة بتتداخل مع شرائح موجودة في %، استخدم «استبدال» بدل «إضافة»', v_clash;
    END IF;
  END IF;

  INSERT INTO public.shipping_rates (shipping_company_id, governorate, weight_from_kg, weight_to_kg, price, is_active)
  SELECT p_company_id, g, n.w_from, n.w_to, n.price, true
    FROM unnest(v_govs) AS g
    CROSS JOIN unnest(v_from, v_to, v_price) AS n(w_from, w_to, price);
  GET DIAGNOSTICS v_inserted = ROW_COUNT;

  RETURN jsonb_build_object('deleted', v_deleted, 'inserted', v_inserted, 'governorates', array_length(v_govs, 1));
END;
$$;

REVOKE ALL ON FUNCTION public.replace_shipping_rate_tiers(uuid, text[], jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.replace_shipping_rate_tiers(uuid, text[], jsonb, text) TO authenticated, service_role;

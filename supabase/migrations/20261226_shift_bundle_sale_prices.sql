-- Moving a bundle's selling price together with a book's.
--
-- A bundle (مجموعة) keeps its «سعر البناء» (base_price: its books bought one by one) true on its own, through
-- refresh_bundle_derived. The price a customer pays for it (sale_price) is the admin's own number and never moves with the books.
-- When a book's selling price changes, the dashboard asks the admin whether the bundles that hold the book should follow by the
-- same amount, and calls this function with the answer. It only ADDS a function: no table, column or row changes when it is
-- created, and nothing else calls it.
--
-- p_shifts: [{ "bundle_variant_id": uuid, "delta": number }]  (delta is the change to make: +50 dearer, -30 cheaper).
-- It is a relative change, not a new price, so it is right even if the bundle's price was edited a moment ago, and the dialog's
-- «from → to» is exactly what is written. All or nothing: any row it cannot apply raises, and none of them is kept.
--
-- What it writes for each bundle copy, the same things the book form writes when a bundle copy's price is edited by hand:
--   product_variant_country_prices (this country): sale_price and price
--   product_variants (the copy itself):            sale_price and price
--   products / product_country_prices (the bundle): sale_price = the cheapest copy's price in this country
-- It runs with the caller's rights (SECURITY INVOKER) so row-level security decides who may change prices, exactly as for the
-- form; a caller who cannot gets an error, never a silent no-op. The audit triggers record every row with the caller's name.
CREATE OR REPLACE FUNCTION public.shift_bundle_sale_prices(p_country_id uuid, p_shifts jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE
  s         record;
  v_product uuid;
  v_old     numeric;
  v_new     numeric;
  v_rows    integer;
  v_min     numeric;
  v_products uuid[] := ARRAY[]::uuid[];
  v_out     jsonb := '[]'::jsonb;
BEGIN
  IF p_country_id IS NULL THEN
    RAISE EXCEPTION 'الدولة مطلوبة' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_shifts IS NULL OR jsonb_typeof(p_shifts) <> 'array' THEN
    RAISE EXCEPTION 'p_shifts لازم يكون قايمة' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_shifts) AS t(item)
     WHERE jsonb_typeof(t.item) <> 'object' OR t.item ->> 'bundle_variant_id' IS NULL OR t.item ->> 'delta' IS NULL
  ) THEN
    RAISE EXCEPTION 'كل تغيير لازم فيه bundle_variant_id وdelta' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- One row per bundle copy (the same copy listed twice is summed), in a fixed order so two runs never wait on each other.
  FOR s IN
    SELECT (t.item ->> 'bundle_variant_id')::uuid AS variant_id,
           sum(round((t.item ->> 'delta')::numeric, 2)) AS delta
      FROM jsonb_array_elements(p_shifts) AS t(item)
     GROUP BY 1
     ORDER BY 1
  LOOP
    CONTINUE WHEN s.delta = 0;

    -- Only a copy of a bundle: never an ordinary book's price.
    SELECT pv.product_id INTO v_product
      FROM product_variants pv
      JOIN products p ON p.id = pv.product_id AND p.is_bundle
     WHERE pv.id = s.variant_id;
    IF v_product IS NULL THEN
      RAISE EXCEPTION 'النسخة دي مش نسخة مجموعة' USING ERRCODE = 'check_violation';
    END IF;

    SELECT COALESCE(cp.sale_price, cp.price) INTO v_old
      FROM product_variant_country_prices cp
     WHERE cp.variant_id = s.variant_id AND cp.country_id = p_country_id
       FOR UPDATE;
    IF NOT FOUND OR v_old IS NULL OR v_old <= 0 THEN
      RAISE EXCEPTION 'المجموعة مالهاش سعر في الدولة دي (أو مفيش صلاحية تعديل الأسعار)' USING ERRCODE = 'no_data_found';
    END IF;

    v_new := round(v_old + s.delta, 2);
    IF v_new <= 0 THEN
      RAISE EXCEPTION 'سعر المجموعة هيبقى صفر أو أقل (% ثم %)', v_old, v_new USING ERRCODE = 'check_violation';
    END IF;

    UPDATE product_variant_country_prices
       SET sale_price = v_new, price = v_new
     WHERE variant_id = s.variant_id AND country_id = p_country_id;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows <> 1 THEN
      RAISE EXCEPTION 'مفيش صلاحية تعديل سعر المجموعة' USING ERRCODE = 'insufficient_privilege';
    END IF;

    UPDATE product_variants
       SET sale_price = v_new, price = v_new
     WHERE id = s.variant_id;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows <> 1 THEN
      RAISE EXCEPTION 'مفيش صلاحية تعديل سعر المجموعة' USING ERRCODE = 'insufficient_privilege';
    END IF;

    v_products := array_append(v_products, v_product);
    v_out := v_out || jsonb_build_object('bundle_variant_id', s.variant_id, 'from', v_old, 'to', v_new);
  END LOOP;

  -- The bundle's own summary price (what the form keeps as the cheapest copy in the country).
  FOR v_product IN SELECT DISTINCT x FROM unnest(v_products) AS x ORDER BY 1 LOOP
    SELECT min(COALESCE(cp.sale_price, cp.price)) INTO v_min
      FROM product_variants pv
      JOIN product_variant_country_prices cp ON cp.variant_id = pv.id AND cp.country_id = p_country_id
     WHERE pv.product_id = v_product AND COALESCE(cp.sale_price, cp.price) > 0;
    IF v_min IS NOT NULL THEN
      UPDATE products SET sale_price = v_min WHERE id = v_product;
      UPDATE product_country_prices SET sale_price = v_min WHERE product_id = v_product AND country_id = p_country_id;
    END IF;
  END LOOP;

  RETURN v_out;
END;
$$;

REVOKE ALL ON FUNCTION public.shift_bundle_sale_prices(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.shift_bundle_sale_prices(uuid, jsonb) TO authenticated, service_role;

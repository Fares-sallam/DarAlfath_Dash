-- Order-time snapshot of offers (2026-12-11).
--
-- An order kept only what was CHARGED: order_items.price_per_item is already the price after the offers, so the dashboard had to
-- GUESS which offer applied (and could not name it for an offer that has since ended or a book whose price changed). This stores
-- the facts when the order is made:
--   order_items.list_price_per_item  the price of ONE copy before any offer (what the cart showed)
--   order_items.offers_applied       the offers that took money off that copy: [{offer_id, name, kind, value, get_discount,
--                                    buy_qty, get_qty, saved_per_item}], oldest rule first; [] = no offer touched it.
-- A row with a NULL list_price_per_item was made before this (or by a path that does not price with offers): the dashboard still
-- infers for those, and says so.
--
-- ADDITIVE and backward compatible:
--   • two nullable columns (+ one shape check) on order_items; no existing row changes;
--   • apply_offers returns the same lines/subtotal/savings/applied/coupon fields as before PLUS `orig_price` and `offers` on each
--     line (callers that ignore them keep working);
--   • create_order_with_stock_deduction and apply_order_edit store the two fields when the item carries them, and behave exactly as
--     before when it does not. The snapshot is best effort by design: whatever is wrong with it (a bad type, numbers that do not add
--     up) drops the snapshot, never the order;
--   • the three functions are patched from their LIVE text (one exact replacement each, asserted), so nothing else in them can drift.
--   • one known limit: when two different «buy N get M» offers give the same percent off on the same line, the free copies of that
--     line are credited to the first of them (the one apply_offers used first); the charged price is unaffected.
-- Rollback copy of the three functions: backups.fn_defs_20270110.

CREATE SCHEMA IF NOT EXISTS backups;
CREATE TABLE IF NOT EXISTS backups.fn_defs_20270110 (
  name     text PRIMARY KEY,
  def      text NOT NULL,
  saved_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE backups.fn_defs_20270110 ENABLE ROW LEVEL SECURITY;
INSERT INTO backups.fn_defs_20270110 (name, def)
SELECT p.proname, pg_get_functiondef(p.oid)
  FROM pg_proc p
 WHERE p.pronamespace = 'public'::regnamespace
   AND p.proname IN ('apply_offers', 'create_order_with_stock_deduction', 'apply_order_edit')
ON CONFLICT (name) DO NOTHING;

-- ── the two columns ──
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS list_price_per_item numeric;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS offers_applied jsonb;
COMMENT ON COLUMN public.order_items.list_price_per_item IS 'Price of one copy before any offer, written when the order was made. NULL = made before this existed (the dashboard infers).';
COMMENT ON COLUMN public.order_items.offers_applied IS 'Offers that took money off one copy of this line, written when the order was made: [{offer_id,name,kind,value,get_discount,buy_qty,get_qty,saved_per_item}]. [] = none; NULL = unknown.';

DO $c$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'order_items_offer_snapshot_shape' AND conrelid = 'public.order_items'::regclass) THEN
    ALTER TABLE public.order_items ADD CONSTRAINT order_items_offer_snapshot_shape CHECK (
      (list_price_per_item IS NULL OR list_price_per_item >= 0)
      AND (offers_applied IS NULL OR (jsonb_typeof(offers_applied) = 'array' AND jsonb_array_length(offers_applied) <= 5))
      AND (offers_applied IS NULL OR list_price_per_item IS NOT NULL)
    );
  END IF;
END
$c$;

-- ── helpers (internal: only the service role / the order functions may call them) ──

-- a JSON number as a number, or NULL for anything else (a string, null, an object, or an absurd size)
CREATE OR REPLACE FUNCTION public._snap_num(p jsonb)
RETURNS numeric
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE WHEN jsonb_typeof(p) = 'number' AND abs((p #>> '{}')::numeric) < 1000000000 THEN (p #>> '{}')::numeric END
$$;

-- What to store for one order line, from the line the order function priced. Never raises: anything off returns NULL, NULL.
CREATE OR REPLACE FUNCTION public._order_item_snapshot(p_line jsonb, p_price numeric, OUT list_price numeric, OUT offers jsonb)
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_list  numeric;
  v_out   jsonb := '[]'::jsonb;
  v_sum   numeric := 0;
  e       jsonb;
  v_kind  text;
  v_id    text;
  v_name  text;
  v_saved numeric;
BEGIN
  list_price := NULL;
  offers := NULL;
  BEGIN
    v_list := public._snap_num(p_line -> 'orig_price');
    IF v_list IS NULL OR v_list < 0 OR p_price IS NULL OR p_price < 0 THEN RETURN; END IF;
    v_list := round(v_list, 2);
    IF v_list < p_price THEN RETURN; END IF;

    -- the offers list must be there (an empty list means "no offer"; a missing one means "not known") and sensible, else no snapshot
    IF jsonb_typeof(p_line -> 'offers') IS DISTINCT FROM 'array' THEN RETURN; END IF;
    IF jsonb_array_length(p_line -> 'offers') > 5 THEN RETURN; END IF;
    FOR e IN SELECT x.value FROM jsonb_array_elements(p_line -> 'offers') AS x(value) LOOP
      IF jsonb_typeof(e) <> 'object' THEN RETURN; END IF;
      v_kind := CASE WHEN jsonb_typeof(e -> 'kind') = 'string' AND (e ->> 'kind') IN ('percent', 'amount', 'buy_get') THEN e ->> 'kind' END;
      v_saved := public._snap_num(e -> 'saved_per_item');
      IF v_kind IS NULL OR v_saved IS NULL OR v_saved < 0 THEN RETURN; END IF;
      v_id := CASE WHEN jsonb_typeof(e -> 'offer_id') = 'string'
                    AND (e ->> 'offer_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN e ->> 'offer_id' END;
      v_name := CASE WHEN jsonb_typeof(e -> 'name') = 'string' THEN left(e ->> 'name', 200) END;
      v_saved := round(v_saved, 2);
      v_sum := v_sum + v_saved;
      v_out := v_out || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
        'offer_id', v_id, 'name', v_name, 'kind', v_kind,
        'value', public._snap_num(e -> 'value'), 'get_discount', public._snap_num(e -> 'get_discount'),
        'buy_qty', public._snap_num(e -> 'buy_qty'), 'get_qty', public._snap_num(e -> 'get_qty'),
        'saved_per_item', v_saved)));
    END LOOP;

    -- the numbers must add up: price before the offers − what the offers took = what was charged
    IF abs((v_list - p_price) - v_sum) > 0.011 THEN RETURN; END IF;
    list_price := v_list;
    offers := v_out;
  EXCEPTION WHEN OTHERS THEN
    list_price := NULL;
    offers := NULL;
  END;
END
$$;

-- The percent / amount offer that set a copy's price (the one apply_offers' price comes from), or NULL when no offer lowered it.
-- Same rules as the public view discount_best_prices that offer_unit_price reads: live window, covers the book, channel, digital
-- only with «include_digital» on the web, country (an offer for one country needs that country active); the best percent and the
-- best amount compete and the cheaper copy wins (a tie goes to the percent).
CREATE OR REPLACE FUNCTION public.offer_winner(p_product uuid, p_is_digital boolean, p_base numeric, p_current numeric, p_channel text, p_country uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_channel text := CASE WHEN p_channel = 'app' THEN 'app' ELSE 'web' END;
  v_dig     boolean := COALESCE(p_is_digital, false);
  v_pct     record;
  v_amt     record;
  v_pp      numeric;
  v_ap      numeric;
BEGIN
  IF p_base IS NULL OR p_base <= 0 OR p_current IS NULL THEN RETURN NULL; END IF;
  IF p_country IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.countries c WHERE c.id = p_country AND c.is_active) THEN RETURN NULL; END IF;

  SELECT o.id, o.name, o.kind, o.value INTO v_pct
    FROM public.discount_offers o JOIN public.discount_offer_products op ON op.offer_id = o.id
   WHERE op.product_id = p_product AND o.kind = 'percent'
     AND o.is_active AND o.starts_at <= now() AND (o.ends_at IS NULL OR o.ends_at > now())
     AND (o.channel = 'all' OR o.channel = v_channel)
     AND (NOT v_dig OR (o.include_digital AND v_channel = 'web'))
     AND (o.country_id IS NULL OR o.country_id = p_country)
   ORDER BY o.value DESC, o.created_at, o.id LIMIT 1;

  SELECT o.id, o.name, o.kind, o.value INTO v_amt
    FROM public.discount_offers o JOIN public.discount_offer_products op ON op.offer_id = o.id
   WHERE op.product_id = p_product AND o.kind = 'amount'
     AND o.is_active AND o.starts_at <= now() AND (o.ends_at IS NULL OR o.ends_at > now())
     AND (o.channel = 'all' OR o.channel = v_channel)
     AND (NOT v_dig OR (o.include_digital AND v_channel = 'web'))
     AND (o.country_id IS NULL OR o.country_id = p_country)
   ORDER BY o.value DESC, o.created_at, o.id LIMIT 1;

  IF v_pct.id IS NOT NULL THEN v_pp := public.offer_price_from(p_base, p_current, v_pct.value, NULL); END IF;
  IF v_amt.id IS NOT NULL THEN v_ap := public.offer_price_from(p_base, p_current, NULL, v_amt.value); END IF;

  IF v_pct.id IS NOT NULL AND v_pp < p_current AND (v_amt.id IS NULL OR v_pp <= v_ap) THEN
    RETURN jsonb_build_object('offer_id', v_pct.id, 'name', v_pct.name, 'kind', v_pct.kind, 'value', v_pct.value);
  ELSIF v_amt.id IS NOT NULL AND v_ap < p_current THEN
    RETURN jsonb_build_object('offer_id', v_amt.id, 'name', v_amt.name, 'kind', v_amt.kind, 'value', v_amt.value);
  END IF;
  RETURN NULL;
END
$$;

REVOKE ALL ON FUNCTION public._snap_num(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._order_item_snapshot(jsonb, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.offer_winner(uuid, boolean, numeric, numeric, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._snap_num(jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public._order_item_snapshot(jsonb, numeric) TO service_role;
GRANT EXECUTE ON FUNCTION public.offer_winner(uuid, boolean, numeric, numeric, text, uuid) TO service_role;

-- ── patch the three live functions: one exact replacement each, asserted, skipped when already patched ──
CREATE OR REPLACE FUNCTION pg_temp._patch_once(p_def text, p_old text, p_new text)
RETURNS text
LANGUAGE plpgsql
AS $f$
DECLARE
  v_hits int := (length(p_def) - length(replace(p_def, p_old, ''))) / greatest(length(p_old), 1);
BEGIN
  IF v_hits <> 1 THEN
    RAISE EXCEPTION 'patch anchor found % times (expected 1): %', v_hits, left(p_old, 90);
  END IF;
  RETURN replace(p_def, p_old, p_new);
END
$f$;

DO $patch$
DECLARE
  v_def text;
BEGIN
  -- apply_offers: each line also says what it cost before any offer and which offers lowered it
  SELECT pg_get_functiondef(p.oid) INTO v_def FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'apply_offers';
  IF v_def IS NULL THEN RAISE EXCEPTION 'apply_offers not found'; END IF;
  IF v_def NOT LIKE '%offer_winner%' THEN
    v_def := pg_temp._patch_once(v_def, E'v_offer   record;\n', E'v_offer   record;\n  v_win     jsonb[];\n  v_tier_off jsonb := ''{}''::jsonb;\n  v_offs    jsonb;\n');
    v_def := pg_temp._patch_once(v_def,
      E'array_agg(j.base_price ORDER BY j.ord)\n    INTO v_var, v_prod, v_qty, v_in, v_price, v_dig, v_base\n',
      E'array_agg(j.base_price ORDER BY j.ord),\n         array_agg(public.offer_winner(j.product_id, j.is_digital, j.base_price, j.unit_price, v_channel, p_country) ORDER BY j.ord)\n    INTO v_var, v_prod, v_qty, v_in, v_price, v_dig, v_base, v_win\n');
    v_def := pg_temp._patch_once(v_def,
      E'        v_tiers := jsonb_set(v_tiers, ARRAY[v_tk], to_jsonb(COALESCE((v_tiers ->> v_tk)::int, 0) + 1), true);\n',
      E'        v_tiers := jsonb_set(v_tiers, ARRAY[v_tk], to_jsonb(COALESCE((v_tiers ->> v_tk)::int, 0) + 1), true);\n        IF NOT (v_tier_off ? v_tk) THEN\n          v_tier_off := v_tier_off || jsonb_build_object(v_tk, jsonb_build_object(\n            ''offer_id'', v_offer.id, ''name'', v_offer.name, ''kind'', ''buy_get'', ''get_discount'', v_offer.get_discount,\n            ''buy_qty'', v_offer.buy_qty, ''get_qty'', v_offer.get_qty));\n        END IF;\n');
    v_def := pg_temp._patch_once(v_def,
      E'    v_rem := v_qty[i] - v_used[i];\n    IF v_rem > 0 THEN\n      v_lines := v_lines || jsonb_build_object(\n        ''variant_id'', v_var[i], ''product_id'', v_prod[i], ''quantity'', v_rem,\n        ''price_per_item'', v_price[i], ''free'', false);\n',
      E'    v_rem := v_qty[i] - v_used[i];\n    v_offs := CASE WHEN v_win[i] IS NULL THEN ''[]''::jsonb\n                   ELSE jsonb_build_array(v_win[i] || jsonb_build_object(''saved_per_item'', v_in[i] - v_price[i])) END;\n    IF v_rem > 0 THEN\n      v_lines := v_lines || jsonb_build_object(\n        ''variant_id'', v_var[i], ''product_id'', v_prod[i], ''quantity'', v_rem,\n        ''price_per_item'', v_price[i], ''free'', false, ''orig_price'', v_in[i], ''offers'', v_offs);\n');
    v_def := pg_temp._patch_once(v_def,
      E'''price_per_item'', v_unit, ''free'', v_pct >= 100, ''list_price'', v_price[i], ''discount_percent'', v_pct);',
      E'''price_per_item'', v_unit, ''free'', v_pct >= 100, ''list_price'', v_price[i], ''discount_percent'', v_pct,\n        ''orig_price'', v_in[i],\n        ''offers'', v_offs || CASE WHEN v_tier_off ? v_tk\n                                  THEN jsonb_build_array((v_tier_off -> v_tk) || jsonb_build_object(''saved_per_item'', v_price[i] - v_unit))\n                                  ELSE ''[]''::jsonb END);');
    EXECUTE v_def;
  END IF;

  -- create_order_with_stock_deduction: store the snapshot the item carries
  SELECT pg_get_functiondef(p.oid) INTO v_def FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'create_order_with_stock_deduction';
  IF v_def IS NULL THEN RAISE EXCEPTION 'create_order_with_stock_deduction not found'; END IF;
  IF v_def NOT LIKE '%_order_item_snapshot%' THEN
    v_def := pg_temp._patch_once(v_def, E'RECORD;\nBEGIN\n  v_country_uuid := CASE', E'RECORD;\n  v_snap_list      NUMERIC;\n  v_snap_offers    JSONB;\nBEGIN\n  v_country_uuid := CASE');
    v_def := pg_temp._patch_once(v_def,
      E'    INSERT INTO order_items (\n      order_id, product_id, variant_id, quantity,\n      price_per_item, discount_per_item, is_digital\n    )\n    VALUES (\n      v_order_id, v_product_id, v_variant_id,\n      v_quantity, v_price, 0, v_is_digital\n    )\n    RETURNING id INTO v_order_item_id;',
      E'    SELECT s.list_price, s.offers INTO v_snap_list, v_snap_offers FROM public._order_item_snapshot(v_item, v_price) s;\n\n    INSERT INTO order_items (\n      order_id, product_id, variant_id, quantity,\n      price_per_item, discount_per_item, is_digital,\n      list_price_per_item, offers_applied\n    )\n    VALUES (\n      v_order_id, v_product_id, v_variant_id,\n      v_quantity, v_price, 0, v_is_digital,\n      v_snap_list, v_snap_offers\n    )\n    RETURNING id INTO v_order_item_id;');
    EXECUTE v_def;
  END IF;

  -- apply_order_edit: a line the customer's edit adds carries its snapshot too (a line that did not change keeps its row as it was)
  SELECT pg_get_functiondef(p.oid) INTO v_def FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'apply_order_edit';
  IF v_def IS NULL THEN RAISE EXCEPTION 'apply_order_edit not found'; END IF;
  IF v_def NOT LIKE '%_order_item_snapshot%' THEN
    v_def := pg_temp._patch_once(v_def,
      E'(e->>''quantity'')::int AS qty, (e->>''price_per_item'')::numeric AS price\n      FROM jsonb_array_elements(p_lines) e\n  LOOP\n    v_item_id := NULL;',
      E'(e->>''quantity'')::int AS qty, (e->>''price_per_item'')::numeric AS price, e AS line\n      FROM jsonb_array_elements(p_lines) e\n  LOOP\n    v_item_id := NULL;');
    v_def := pg_temp._patch_once(v_def,
      E'      INSERT INTO public.order_items (order_id, product_id, variant_id, quantity, price_per_item, discount_per_item, is_digital)\n      VALUES (p_order_id, r.product_id, r.variant_id, r.qty, r.price, 0, false)\n      RETURNING id INTO v_item_id;',
      E'      INSERT INTO public.order_items (order_id, product_id, variant_id, quantity, price_per_item, discount_per_item, is_digital, list_price_per_item, offers_applied)\n      SELECT p_order_id, r.product_id, r.variant_id, r.qty, r.price, 0, false, s.list_price, s.offers\n        FROM public._order_item_snapshot(r.line, r.price) s\n      RETURNING id INTO v_item_id;');
    EXECUTE v_def;
  END IF;
END
$patch$;

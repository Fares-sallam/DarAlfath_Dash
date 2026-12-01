-- Discount offers («الخصومات والعروض», 2026-12-01).
--
-- A discount is a row in `discount_offers` with a period, a channel (website / app / both) and a list of targets: hand-picked
-- books, and/or catalog items (a section, a series or a category: everything under it counts, sub-items included).
-- Every offer says whether a coupon code may be used together with it («allow_coupon»). An offer that does not allow it, and
-- that is really in effect in a cart, blocks coupons: a coupon for the whole order is refused while the cart holds such a book,
-- and a coupon for one particular book is refused only for that book (apply_offers says which books are blocked and by which
-- offer; the order functions apply the rule), always with a message that names the offer.
-- Three kinds:
--   percent   a percentage off the book's price before any discount
--   amount    a fixed amount in pounds off each copy
--   buy_get   «اشتري N وخذ M بخصم D٪» (D = 100 means free): in a cart, for every N+M copies of the same book the M cheapest get D% off.
--             «Same book» is the default; the offer can also be set to mix the books it covers.
--
-- NOTHING that exists is changed in its meaning:
--   * no book's stored price is touched; the price shown and charged is computed from the offers that are live right now,
--     so a period that ends simply stops applying (no job needed);
--   * when several offers cover one book the LOWEST price wins (they are never added together), and a book's own sale price
--     still wins when it is lower;
--   * with no offer in the table the two public views return exactly the rows they returned before (checked in the migration
--     test: zero differences both ways).
-- The same SQL decides the price for the card (the two views), the cart (apply_offers from the browser) and the three order
-- functions (apply_offers from the edge functions), so the three can never disagree.

-- ── 1. The offers and what they target ────────────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.discount_offers (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  name              text        NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  kind              text        NOT NULL CHECK (kind IN ('percent', 'amount', 'buy_get')),
  value             numeric(10,2),
  buy_qty           smallint,
  get_qty           smallint,
  get_discount      numeric(5,2),
  same_product_only boolean     NOT NULL DEFAULT true,
  include_digital   boolean     NOT NULL DEFAULT false,
  allow_coupon      boolean     NOT NULL DEFAULT true,
  channel           text        NOT NULL DEFAULT 'all' CHECK (channel IN ('all', 'web', 'app')),
  country_id        uuid        REFERENCES public.countries(id) ON DELETE CASCADE,
  starts_at         timestamptz NOT NULL DEFAULT now(),
  ends_at           timestamptz,
  is_active         boolean     NOT NULL DEFAULT true,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT discount_offers_shape CHECK (
       (kind = 'percent' AND value IS NOT NULL AND value > 0 AND value <= 95 AND buy_qty IS NULL AND get_qty IS NULL AND get_discount IS NULL)
    OR (kind = 'amount'  AND value IS NOT NULL AND value > 0                 AND buy_qty IS NULL AND get_qty IS NULL AND get_discount IS NULL)
    OR (kind = 'buy_get' AND value IS NULL AND buy_qty BETWEEN 1 AND 50 AND get_qty BETWEEN 1 AND 20
                         AND get_discount IS NOT NULL AND get_discount > 0 AND get_discount <= 100)
  ),
  CONSTRAINT discount_offers_dates CHECK (ends_at IS NULL OR ends_at > starts_at)
);

CREATE TABLE IF NOT EXISTS public.discount_offer_targets (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  offer_id   uuid   NOT NULL REFERENCES public.discount_offers(id) ON DELETE CASCADE,
  product_id uuid   REFERENCES public.products(id) ON DELETE CASCADE,
  node_id    uuid   REFERENCES public.catalog_nodes(id) ON DELETE CASCADE,
  CONSTRAINT discount_offer_targets_one CHECK ((product_id IS NOT NULL) <> (node_id IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS discount_offer_targets_product_uq ON public.discount_offer_targets (offer_id, product_id) WHERE product_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS discount_offer_targets_node_uq    ON public.discount_offer_targets (offer_id, node_id)    WHERE node_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS discount_offers_live_idx ON public.discount_offers (starts_at, ends_at) WHERE is_active;

ALTER TABLE public.discount_offers        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.discount_offer_targets ENABLE ROW LEVEL SECURITY;

-- Only admins read or write the tables. Customers get what they need through the live view and the functions below
-- (which show only offers that are on right now).
DROP POLICY IF EXISTS discount_offers_admin_all ON public.discount_offers;
CREATE POLICY discount_offers_admin_all ON public.discount_offers
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS discount_offer_targets_admin_all ON public.discount_offer_targets;
CREATE POLICY discount_offer_targets_admin_all ON public.discount_offer_targets
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

REVOKE ALL ON public.discount_offers, public.discount_offer_targets FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.discount_offers, public.discount_offer_targets TO authenticated;

CREATE OR REPLACE FUNCTION public.set_discount_offers_updated_at()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS discount_offers_updated_at ON public.discount_offers;
CREATE TRIGGER discount_offers_updated_at BEFORE UPDATE ON public.discount_offers
  FOR EACH ROW EXECUTE FUNCTION public.set_discount_offers_updated_at();

-- ── 2. Which books an offer covers ────────────────────────────────────────────────────────────────────────────────────────
-- Hand-picked books, plus every book linked to a targeted catalog item or to anything below it (a series covers its
-- categories). Not for customers: it lists the targets of offers that may not be live.

CREATE OR REPLACE VIEW public.discount_offer_products WITH (security_invoker = false) AS
WITH RECURSIVE tree AS (
  SELECT t.offer_id, t.node_id
    FROM public.discount_offer_targets t
   WHERE t.node_id IS NOT NULL
  UNION
  SELECT tr.offer_id, n.id
    FROM tree tr
    JOIN public.catalog_nodes n ON n.parent_id = tr.node_id
)
SELECT t.offer_id, t.product_id
  FROM public.discount_offer_targets t
 WHERE t.product_id IS NOT NULL
UNION
SELECT tr.offer_id, pn.product_id
  FROM tree tr
  JOIN public.product_nodes pn ON pn.node_id = tr.node_id;

REVOKE ALL ON public.discount_offer_products FROM anon, authenticated;

-- ── 3. The price after the percentage / amount offers ─────────────────────────────────────────────────────────────────────
-- `discount_best_prices` answers, once per query, «for this book, on this channel, in this country: what is the biggest
-- percentage and the biggest amount on offer right now?». Among percentage offers the biggest percentage gives the lowest price
-- (the same for amounts), so the best of many offers is the best of their maxima. It is a handful of rows (only books that a
-- live offer covers), which keeps the two public views as fast as they were. Digital copies appear only for offers that include
-- them, and then on the website only (the app sells them through the store's own billing).
-- A row with a NULL country is for a caller that does not know the country: only offers that are not tied to a country.

CREATE OR REPLACE VIEW public.discount_best_prices WITH (security_invoker = false) AS
WITH live AS (
  SELECT o.id, o.kind, o.value, o.channel, o.country_id, o.include_digital, o.allow_coupon
    FROM public.discount_offers o
   WHERE o.kind IN ('percent', 'amount')
     AND o.is_active AND o.starts_at <= now() AND (o.ends_at IS NULL OR o.ends_at > now())
), cover AS (
  SELECT l.*, op.product_id
    FROM live l
    JOIN public.discount_offer_products op ON op.offer_id = l.id
), shaped AS (
  SELECT c.product_id, ch.channel, dg.is_digital, c.kind, c.value, c.allow_coupon, c.country_id AS offer_country
    FROM cover c
    CROSS JOIN (VALUES ('web'), ('app')) AS ch(channel)
    CROSS JOIN (VALUES (false), (true)) AS dg(is_digital)
   WHERE c.channel IN ('all', ch.channel)
     AND (NOT dg.is_digital OR (c.include_digital AND ch.channel = 'web'))
)
SELECT s.product_id, s.channel, s.is_digital, co.id AS country_id,
       MAX(s.value) FILTER (WHERE s.kind = 'percent') AS best_pct,
       MAX(s.value) FILTER (WHERE s.kind = 'amount')  AS best_amt,
       MAX(s.value) FILTER (WHERE s.kind = 'percent' AND NOT s.allow_coupon) AS blk_pct,
       MAX(s.value) FILTER (WHERE s.kind = 'amount'  AND NOT s.allow_coupon) AS blk_amt
  FROM shaped s
  JOIN public.countries co ON co.is_active AND (s.offer_country IS NULL OR s.offer_country = co.id)
 GROUP BY s.product_id, s.channel, s.is_digital, co.id
UNION ALL
SELECT s.product_id, s.channel, s.is_digital, NULL::uuid AS country_id,
       MAX(s.value) FILTER (WHERE s.kind = 'percent'),
       MAX(s.value) FILTER (WHERE s.kind = 'amount'),
       MAX(s.value) FILTER (WHERE s.kind = 'percent' AND NOT s.allow_coupon),
       MAX(s.value) FILTER (WHERE s.kind = 'amount'  AND NOT s.allow_coupon)
  FROM shaped s
 WHERE s.offer_country IS NULL
 GROUP BY s.product_id, s.channel, s.is_digital;

REVOKE ALL ON public.discount_best_prices FROM anon, authenticated;

-- The arithmetic, in one place (the views, the cart and the dashboard preview all go through it). p_base = the price before any
-- discount, p_current = what the book sells at now. The lower price wins; never below 1 pound.
CREATE OR REPLACE FUNCTION public.offer_price_from(p_base numeric, p_current numeric, p_pct numeric, p_amt numeric)
RETURNS numeric
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE
    WHEN p_base IS NULL OR p_base <= 0 THEN p_current
    ELSE LEAST(
      p_current,
      CASE WHEN p_pct IS NULL THEN p_current ELSE GREATEST(round(p_base * (1 - p_pct / 100), 2), 1) END,
      CASE WHEN p_amt IS NULL THEN p_current ELSE GREATEST(p_base - p_amt, 1) END)
  END;
$$;

GRANT EXECUTE ON FUNCTION public.offer_price_from(numeric, numeric, numeric, numeric) TO anon, authenticated, service_role;

-- One book, looked up by hand (used for the lines of a cart).
CREATE OR REPLACE FUNCTION public.offer_unit_price(
  p_product uuid, p_is_digital boolean, p_base numeric, p_current numeric, p_channel text, p_country uuid
) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.offer_price_from(p_base, p_current, bp.best_pct, bp.best_amt)
    FROM (SELECT 1) one
    LEFT JOIN public.discount_best_prices bp
           ON bp.product_id = p_product AND bp.channel = p_channel
          AND bp.is_digital = COALESCE(p_is_digital, false)
          AND bp.country_id IS NOT DISTINCT FROM p_country;
$$;

REVOKE ALL ON FUNCTION public.offer_unit_price(uuid, boolean, numeric, numeric, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.offer_unit_price(uuid, boolean, numeric, numeric, text, uuid) TO anon, authenticated, service_role;

-- Whether a percentage / amount offer that does NOT allow coupons is what sets this book's price: its price (from the price
-- before any discount) is lower than that price and no cheaper price (another offer, the book's own sale) beats it.
-- p_final = the price the book sells at after the offers (what offer_unit_price returned).
CREATE OR REPLACE FUNCTION public.offer_blocks_coupon(
  p_product uuid, p_is_digital boolean, p_base numeric, p_final numeric, p_channel text, p_country uuid
) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(
    (SELECT (bp.blk_pct IS NOT NULL OR bp.blk_amt IS NOT NULL)
            AND public.offer_price_from(p_base, p_base, bp.blk_pct, bp.blk_amt) < p_base
            AND public.offer_price_from(p_base, p_base, bp.blk_pct, bp.blk_amt) <= p_final
       FROM public.discount_best_prices bp
      WHERE bp.product_id = p_product AND bp.channel = p_channel
        AND bp.is_digital = COALESCE(p_is_digital, false)
        AND bp.country_id IS NOT DISTINCT FROM p_country
      LIMIT 1),
    false);
$$;

REVOKE ALL ON FUNCTION public.offer_blocks_coupon(uuid, boolean, numeric, numeric, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.offer_blocks_coupon(uuid, boolean, numeric, numeric, text, uuid) TO anon, authenticated, service_role;

-- The names of the live percentage / amount offers that do not allow coupons and cover this book on this channel.
CREATE OR REPLACE FUNCTION public.offer_blocking_names(p_product uuid, p_is_digital boolean, p_channel text, p_country uuid)
RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(array_agg(DISTINCT o.name), '{}')
    FROM public.discount_offers o
    JOIN public.discount_offer_products op ON op.offer_id = o.id AND op.product_id = p_product
   WHERE o.kind IN ('percent', 'amount') AND NOT o.allow_coupon
     AND o.is_active AND o.starts_at <= now() AND (o.ends_at IS NULL OR o.ends_at > now())
     AND o.channel IN ('all', p_channel)
     AND (o.country_id IS NULL OR o.country_id = p_country)
     AND (NOT COALESCE(p_is_digital, false) OR (o.include_digital AND p_channel = 'web'));
$$;

REVOKE ALL ON FUNCTION public.offer_blocking_names(uuid, boolean, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.offer_blocking_names(uuid, boolean, text, uuid) TO anon, authenticated, service_role;

-- ── 4. A cart through the offers ──────────────────────────────────────────────────────────────────────────────────────────
-- p_items: [{variant_id, quantity, unit_price}], unit_price = what one copy costs before the offers (the caller's own price;
-- when missing, the price from the database). Returns
--   lines     the cart as it should be charged: unit prices after the percentage / amount offers; and the copies a
--             buy-and-get offer discounts come back as their own lines («list_price» = what they would cost, «free»: true
--             when the discount is 100%, price 0)
--   subtotal  the sum of the lines
--   savings   what the offers took off the cart (compared with the unit prices that came in)
--   applied   which offers did something and how much each took off
--   coupon_blocked_by        the names of the offers in effect in this cart that do not allow a coupon (a coupon for the whole order
--                            is refused while this is not empty)
--   coupon_blocked_products  {product id: [offer names]}: the books those offers are in effect on (a coupon for one book is
--                            refused when that book is in this list)
-- «Buy N, get M at D% off»: for every N+M copies of the offer's books in the cart (of the same book, unless the offer says
-- otherwise) the M cheapest get D% off. The same copy is never discounted by two offers; when several offers cover a book
-- the one that is worth the most per copy goes first.
-- The order functions charge exactly these lines, so the total the customer pays, the order's items and the payment amount
-- always agree.

CREATE OR REPLACE FUNCTION public.apply_offers(p_items jsonb, p_channel text, p_country uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_channel text := CASE WHEN p_channel = 'app' THEN 'app' ELSE 'web' END;
  v_n       int;
  v_var     uuid[];
  v_prod    uuid[];
  v_qty     int[];
  v_in      numeric[];
  v_price   numeric[];
  v_dig     boolean[];
  v_used    int[];
  v_tiers   jsonb := '{}'::jsonb;
  v_blocked text[] := '{}';
  v_blk_prod jsonb := '{}'::jsonb;
  v_names   text[];
  v_nm      text;
  g2        int;
  v_base    numeric[];
  v_offer   record;
  v_prods   uuid[];
  v_elig    int[];
  v_idx     int[];
  v_key     uuid;
  v_total   int;
  v_k       int;
  v_saved   numeric;
  v_off_sum numeric;
  v_r       record;
  v_lines   jsonb := '[]'::jsonb;
  v_applied jsonb := '[]'::jsonb;
  v_subtotal numeric := 0;
  v_original numeric := 0;
  v_rem     int;
  v_tk      text;
  v_pct     numeric;
  v_cnt     int;
  v_unit    numeric;
  i         int;
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RETURN jsonb_build_object('lines', '[]'::jsonb, 'subtotal', 0, 'savings', 0, 'applied', '[]'::jsonb, 'coupon_blocked_by', '[]'::jsonb, 'coupon_blocked_products', '{}'::jsonb);
  END IF;

  WITH l AS (
    SELECT e.ord,
           (e.v ->> 'variant_id')::uuid                                  AS variant_id,
           GREATEST(1, COALESCE((e.v ->> 'quantity')::int, 1))            AS qty,
           (e.v ->> 'unit_price')::numeric                                AS unit_price
      FROM jsonb_array_elements(p_items) WITH ORDINALITY AS e(v, ord)
  ), j AS (
    SELECT l.ord, l.variant_id, l.qty, pv.product_id,
           (pv.variant_type = 'رقمي') AS is_digital,
           COALESCE(l.unit_price, pvcp.sale_price, pv.sale_price, pvcp.price, pv.price) AS unit_price,
           COALESCE(pvcp.base_price, pv.base_price, pvcp.price, pv.price)               AS base_price
      FROM l
      JOIN public.product_variants pv ON pv.id = l.variant_id
      LEFT JOIN public.product_variant_country_prices pvcp
             ON pvcp.variant_id = pv.id AND pvcp.country_id = p_country
  )
  SELECT array_agg(j.variant_id ORDER BY j.ord),
         array_agg(j.product_id ORDER BY j.ord),
         array_agg(j.qty ORDER BY j.ord),
         array_agg(j.unit_price ORDER BY j.ord),
         array_agg(public.offer_unit_price(j.product_id, j.is_digital, j.base_price, j.unit_price, v_channel, p_country) ORDER BY j.ord),
         array_agg(j.is_digital ORDER BY j.ord),
         array_agg(j.base_price ORDER BY j.ord)
    INTO v_var, v_prod, v_qty, v_in, v_price, v_dig, v_base
    FROM j;

  v_n := COALESCE(array_length(v_var, 1), 0);
  IF v_n <> jsonb_array_length(p_items) THEN
    RAISE EXCEPTION 'منتج غير موجود في السلة.';
  END IF;

  v_used := array_fill(0, ARRAY[v_n]);

  -- a percentage / amount offer that does not allow coupons and that sets a book's price blocks coupon codes on this order
  FOR i IN 1 .. v_n LOOP
    IF public.offer_blocks_coupon(v_prod[i], v_dig[i], v_base[i], v_price[i], v_channel, p_country) THEN
      v_names := public.offer_blocking_names(v_prod[i], v_dig[i], v_channel, p_country);
      v_blocked := v_blocked || v_names;
      FOREACH v_nm IN ARRAY v_names LOOP
        v_blk_prod := jsonb_set(v_blk_prod, ARRAY[v_prod[i]::text],
          COALESCE(v_blk_prod -> v_prod[i]::text, '[]'::jsonb)
          || CASE WHEN COALESCE(v_blk_prod -> v_prod[i]::text, '[]'::jsonb) @> to_jsonb(v_nm) THEN '[]'::jsonb ELSE jsonb_build_array(v_nm) END,
          true);
      END LOOP;
    END IF;
  END LOOP;

  FOR v_offer IN
    SELECT o.*
      FROM public.discount_offers o
     WHERE o.kind = 'buy_get'
       AND o.is_active AND o.starts_at <= now() AND (o.ends_at IS NULL OR o.ends_at > now())
       AND o.channel IN ('all', v_channel)
       AND (o.country_id IS NULL OR o.country_id = p_country)
     ORDER BY (o.get_discount * o.get_qty / (o.buy_qty + o.get_qty)) DESC, o.created_at, o.id
  LOOP
    SELECT COALESCE(array_agg(op.product_id), '{}') INTO v_prods
      FROM public.discount_offer_products op WHERE op.offer_id = v_offer.id;

    v_elig := ARRAY(
      SELECT g FROM generate_series(1, v_n) g
       WHERE v_prod[g] = ANY (v_prods)
         AND (NOT v_dig[g] OR (v_offer.include_digital AND v_channel = 'web'))
         AND v_qty[g] - v_used[g] > 0
       ORDER BY g);
    CONTINUE WHEN COALESCE(array_length(v_elig, 1), 0) = 0;

    v_off_sum := 0;
    FOR v_key IN
      SELECT DISTINCT CASE WHEN v_offer.same_product_only THEN v_prod[g] END FROM unnest(v_elig) AS g
    LOOP
      v_idx := ARRAY(
        SELECT g FROM unnest(v_elig) AS g
         WHERE NOT v_offer.same_product_only OR v_prod[g] = v_key
         ORDER BY g);
      v_total := COALESCE((SELECT SUM(v_qty[g] - v_used[g]) FROM unnest(v_idx) AS g), 0);
      v_k := (v_total / (v_offer.buy_qty + v_offer.get_qty)) * v_offer.get_qty;
      CONTINUE WHEN v_k <= 0;

      v_saved := 0;
      FOR v_r IN
        SELECT g AS idx FROM unnest(v_idx) AS g, LATERAL generate_series(1, v_qty[g] - v_used[g]) AS u
         ORDER BY v_price[g], g
         LIMIT v_k
      LOOP
        v_used[v_r.idx] := v_used[v_r.idx] + 1;
        v_tk := v_r.idx::text || ':' || v_offer.get_discount::text;
        v_tiers := jsonb_set(v_tiers, ARRAY[v_tk], to_jsonb(COALESCE((v_tiers ->> v_tk)::int, 0) + 1), true);
        v_saved := v_saved + v_price[v_r.idx]
                   - CASE WHEN v_offer.get_discount >= 100 THEN 0 ELSE round(v_price[v_r.idx] * (1 - v_offer.get_discount / 100), 2) END;
      END LOOP;
      v_off_sum := v_off_sum + v_saved;
      -- the books of a group that really got the discount are blocked for a coupon on that book
      IF v_saved > 0 AND NOT v_offer.allow_coupon THEN
        FOREACH g2 IN ARRAY v_idx LOOP
          v_blk_prod := jsonb_set(v_blk_prod, ARRAY[v_prod[g2]::text],
            COALESCE(v_blk_prod -> v_prod[g2]::text, '[]'::jsonb)
            || CASE WHEN COALESCE(v_blk_prod -> v_prod[g2]::text, '[]'::jsonb) @> to_jsonb(v_offer.name) THEN '[]'::jsonb ELSE jsonb_build_array(v_offer.name) END,
            true);
        END LOOP;
      END IF;
    END LOOP;

    IF v_off_sum > 0 AND NOT v_offer.allow_coupon THEN
      v_blocked := v_blocked || v_offer.name;
    END IF;
    IF v_off_sum > 0 THEN
      v_applied := v_applied || jsonb_build_object(
        'offer_id', v_offer.id, 'name', v_offer.name, 'kind', v_offer.kind, 'get_discount', v_offer.get_discount, 'savings', v_off_sum);
    END IF;
  END LOOP;

  FOR i IN 1 .. v_n LOOP
    v_original := v_original + v_in[i] * v_qty[i];
    v_rem := v_qty[i] - v_used[i];
    IF v_rem > 0 THEN
      v_lines := v_lines || jsonb_build_object(
        'variant_id', v_var[i], 'product_id', v_prod[i], 'quantity', v_rem,
        'price_per_item', v_price[i], 'free', false);
      v_subtotal := v_subtotal + v_price[i] * v_rem;
    END IF;
    -- the discounted copies of this line, the biggest discount first
    FOR v_tk IN
      SELECT k FROM jsonb_object_keys(v_tiers) AS k
       WHERE split_part(k, ':', 1)::int = i
       ORDER BY split_part(k, ':', 2)::numeric DESC
    LOOP
      v_pct  := split_part(v_tk, ':', 2)::numeric;
      v_cnt  := (v_tiers ->> v_tk)::int;
      v_unit := CASE WHEN v_pct >= 100 THEN 0 ELSE round(v_price[i] * (1 - v_pct / 100), 2) END;
      v_lines := v_lines || jsonb_build_object(
        'variant_id', v_var[i], 'product_id', v_prod[i], 'quantity', v_cnt,
        'price_per_item', v_unit, 'free', v_pct >= 100, 'list_price', v_price[i], 'discount_percent', v_pct);
      v_subtotal := v_subtotal + v_unit * v_cnt;
    END LOOP;
  END LOOP;

  RETURN jsonb_build_object(
    'lines', v_lines, 'subtotal', v_subtotal, 'savings', v_original - v_subtotal, 'applied', v_applied,
    'coupon_blocked_by', (SELECT COALESCE(jsonb_agg(DISTINCT n), '[]'::jsonb) FROM unnest(v_blocked) AS n),
    'coupon_blocked_products', v_blk_prod);
END;
$$;

REVOKE ALL ON FUNCTION public.apply_offers(jsonb, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.apply_offers(jsonb, text, uuid) TO anon, authenticated, service_role;

-- ── 5. What customers may see: the offers that are on right now ──────────────────────────────────────────────────────────
-- One row per (offer, book). Used for the «اشتري 2 وخذ 1 مجانًا» label on a book's card and page; prices themselves come
-- through the two views below.

CREATE OR REPLACE VIEW public.discount_offers_live WITH (security_invoker = false) AS
SELECT o.id AS offer_id, o.name, o.kind, o.value, o.buy_qty, o.get_qty, o.get_discount, o.same_product_only, o.include_digital, o.allow_coupon,
       o.channel, o.country_id, o.ends_at, op.product_id
  FROM public.discount_offers o
  JOIN public.discount_offer_products op ON op.offer_id = o.id
 WHERE o.is_active AND o.starts_at <= now() AND (o.ends_at IS NULL OR o.ends_at > now());

REVOKE ALL ON public.discount_offers_live FROM anon, authenticated;
GRANT SELECT ON public.discount_offers_live TO anon, authenticated;

-- ── 6. The two public views take the offers into account ─────────────────────────────────────────────────────────────────
-- Same columns in the same order. `old_price` stays the price before any discount, so the card's strike-through price and
-- percentage come out of the new price by themselves.

CREATE OR REPLACE VIEW public.product_variants_public AS
 SELECT pv.id AS variant_id,
    pv.product_id,
    p.title,
    pv.variant_name,
    pv.variant_type,
    pv.sku,
    co.id AS country_id,
    co.code AS country_code,
    co.currency,
    co.currency_symbol,
    pr.old_price,
    pr.web_price AS new_price,
    pr.web_price AS price,
        CASE
            WHEN (pr.old_price > pr.web_price) THEN round((((pr.old_price - pr.web_price) / pr.old_price) * (100)::numeric), 0)
            ELSE (0)::numeric
        END AS discount_percent,
    (pv.variant_type = 'رقمي'::text) AS is_digital,
        CASE
            WHEN (pv.variant_type = 'رقمي'::text) THEN true
            WHEN p.is_bundle THEN (bundle_available_stock(pv.id, co.id) > 0)
            WHEN ((COALESCE(pi.stock, 0) - COALESCE(pi.reserved_stock, 0)) > 0) THEN true
            ELSE false
        END AS is_available,
        CASE
            WHEN (pv.variant_type = 'رقمي'::text) THEN NULL::integer
            WHEN p.is_bundle THEN bundle_available_stock(pv.id, co.id)
            ELSE GREATEST((COALESCE(pi.stock, 0) - COALESCE(pi.reserved_stock, 0)), 0)
        END AS available_stock,
    pv.weight_kg,
    pr.app_price,
        CASE
            WHEN (pr.old_price > pr.app_price) THEN round((((pr.old_price - pr.app_price) / pr.old_price) * (100)::numeric), 0)
            ELSE (0)::numeric
        END AS app_discount_percent,
    pv.sale_channel
   FROM ((((((((product_variants pv
     JOIN products p ON ((p.id = pv.product_id)))
     JOIN countries co ON ((co.is_active = true)))
     LEFT JOIN product_variant_country_prices pvcp ON (((pvcp.variant_id = pv.id) AND (pvcp.country_id = co.id))))
     LEFT JOIN product_inventory pi ON (((pi.product_id = pv.product_id) AND (pi.variant_id = pv.id) AND (pi.country_id = co.id))))
     LEFT JOIN discount_best_prices bw ON ((bw.product_id = pv.product_id) AND (bw.channel = 'web'::text) AND (bw.is_digital = (pv.variant_type = 'رقمي'::text)) AND (bw.country_id = co.id)))
     LEFT JOIN discount_best_prices ba ON ((ba.product_id = pv.product_id) AND (ba.channel = 'app'::text) AND (ba.is_digital = (pv.variant_type = 'رقمي'::text)) AND (ba.country_id = co.id)))
     CROSS JOIN LATERAL ( SELECT COALESCE(pvcp.base_price, pv.base_price, pvcp.price, pv.price) AS old_price,
            COALESCE(pvcp.sale_price, pv.sale_price, pvcp.price, pv.price) AS sale_price) b)
     CROSS JOIN LATERAL ( SELECT b.old_price,
                offer_price_from(b.old_price,
                    CASE
                        WHEN (pv.sale_channel = ANY (ARRAY['all'::text, 'web'::text])) THEN b.sale_price
                        ELSE GREATEST(b.old_price, b.sale_price)
                    END, bw.best_pct, bw.best_amt) AS web_price,
                offer_price_from(b.old_price,
                    CASE
                        WHEN (pv.sale_channel = ANY (ARRAY['all'::text, 'app'::text])) THEN b.sale_price
                        ELSE GREATEST(b.old_price, b.sale_price)
                    END, ba.best_pct, ba.best_amt) AS app_price) pr)
  WHERE ((p.is_active = true) AND (COALESCE(pvcp.sale_price, pv.sale_price, pvcp.price, pv.price, (0)::numeric) > (0)::numeric));

CREATE OR REPLACE VIEW public.products_public_catalog AS
 WITH variant_rows AS (
         SELECT pv.product_id,
            co.id AS country_id,
            co.code AS country_code,
            co.currency,
            co.currency_symbol,
            COALESCE(pvcp.base_price, pv.base_price, pvcp.price, pv.price) AS old_price,
            COALESCE(pvcp.base_price, pv.base_price) AS base_only,
            offer_price_from(COALESCE(pvcp.base_price, pv.base_price, pvcp.price, pv.price),
                CASE
                    WHEN (pv.sale_channel = ANY (ARRAY['all'::text, 'web'::text])) THEN COALESCE(pvcp.sale_price, pv.sale_price, pvcp.price, pv.price)
                    ELSE GREATEST(COALESCE(pvcp.base_price, pv.base_price, pvcp.price, pv.price), COALESCE(pvcp.sale_price, pv.sale_price, pvcp.price, pv.price))
                END, bw.best_pct, bw.best_amt) AS web_price,
            offer_price_from(COALESCE(pvcp.base_price, pv.base_price, pvcp.price, pv.price),
                CASE
                    WHEN (pv.sale_channel = ANY (ARRAY['all'::text, 'app'::text])) THEN COALESCE(pvcp.sale_price, pv.sale_price, pvcp.price, pv.price)
                    ELSE GREATEST(COALESCE(pvcp.base_price, pv.base_price, pvcp.price, pv.price), COALESCE(pvcp.sale_price, pv.sale_price, pvcp.price, pv.price))
                END, ba.best_pct, ba.best_amt) AS app_price
           FROM ((((product_variants pv
             JOIN countries co ON ((co.is_active = true)))
             LEFT JOIN product_variant_country_prices pvcp ON (((pvcp.variant_id = pv.id) AND (pvcp.country_id = co.id))))
             LEFT JOIN discount_best_prices bw ON ((bw.product_id = pv.product_id) AND (bw.channel = 'web'::text) AND (bw.is_digital = (pv.variant_type = 'رقمي'::text)) AND (bw.country_id = co.id)))
             LEFT JOIN discount_best_prices ba ON ((ba.product_id = pv.product_id) AND (ba.channel = 'app'::text) AND (ba.is_digital = (pv.variant_type = 'رقمي'::text)) AND (ba.country_id = co.id)))
          WHERE (COALESCE(pvcp.sale_price, pv.sale_price, pvcp.price, pv.price, (0)::numeric) > (0)::numeric)
        ), variant_prices AS (
         SELECT variant_rows.product_id,
            variant_rows.country_id,
            variant_rows.country_code,
            variant_rows.currency,
            variant_rows.currency_symbol,
            min(
                CASE
                    WHEN (variant_rows.web_price > (0)::numeric) THEN variant_rows.web_price
                    ELSE NULL::numeric
                END) AS min_price,
            max(
                CASE
                    WHEN (variant_rows.web_price > (0)::numeric) THEN variant_rows.web_price
                    ELSE NULL::numeric
                END) AS max_price,
            min(variant_rows.old_price) AS min_old_price,
            max(
                CASE
                    WHEN ((variant_rows.base_only > variant_rows.web_price) AND (variant_rows.base_only > (0)::numeric)) THEN round((((variant_rows.base_only - variant_rows.web_price) / variant_rows.base_only) * (100)::numeric), 0)
                    ELSE (0)::numeric
                END) AS max_discount_pct,
            count(*) AS variant_count,
            min(
                CASE
                    WHEN (variant_rows.app_price > (0)::numeric) THEN variant_rows.app_price
                    ELSE NULL::numeric
                END) AS app_min_price,
            max(
                CASE
                    WHEN (variant_rows.app_price > (0)::numeric) THEN variant_rows.app_price
                    ELSE NULL::numeric
                END) AS app_max_price,
            max(
                CASE
                    WHEN ((variant_rows.base_only > variant_rows.app_price) AND (variant_rows.base_only > (0)::numeric)) THEN round((((variant_rows.base_only - variant_rows.app_price) / variant_rows.base_only) * (100)::numeric), 0)
                    ELSE (0)::numeric
                END) AS app_max_discount_pct
           FROM variant_rows
          GROUP BY variant_rows.product_id, variant_rows.country_id, variant_rows.country_code, variant_rows.currency, variant_rows.currency_symbol
        )
 SELECT p.id AS product_id,
    p.title,
    p.author,
    p.description,
    COALESCE(( SELECT pi2.url
           FROM product_images pi2
          WHERE (pi2.product_id = p.id)
          ORDER BY pi2.is_primary DESC, pi2.sort_order
         LIMIT 1), p.cover_url) AS main_image_url,
    p.cover_url,
    p.category_id,
    c.name AS category_name,
    c.slug AS category_slug,
    p.isbn,
    p.keywords,
    p.type,
    vp.country_id,
    vp.country_code,
    vp.currency,
    vp.currency_symbol,
    vp.min_price,
    vp.max_price,
    vp.min_price AS starting_price,
    vp.variant_count,
        CASE
            WHEN (vp.min_old_price > vp.min_price) THEN vp.min_old_price
            ELSE NULL::numeric
        END AS old_price,
    vp.min_price AS new_price,
        CASE
            WHEN (vp.min_old_price > vp.min_price) THEN round((((vp.min_old_price - vp.min_price) / vp.min_old_price) * (100)::numeric), 0)
            ELSE (0)::numeric
        END AS discount_percent,
    COALESCE(jsonb_agg(jsonb_build_object('id', pi.id, 'url', pi.url, 'alt_text', pi.alt_text, 'is_primary', pi.is_primary, 'sort_order', pi.sort_order) ORDER BY pi.is_primary DESC, pi.sort_order) FILTER (WHERE (pi.id IS NOT NULL)), '[]'::jsonb) AS images,
    p.created_at,
    vp.max_discount_pct,
    p.is_bundle,
    vp.app_min_price,
    vp.app_max_price,
        CASE
            WHEN (vp.min_old_price > vp.app_min_price) THEN vp.min_old_price
            ELSE NULL::numeric
        END AS app_old_price,
    vp.app_min_price AS app_new_price,
        CASE
            WHEN (vp.min_old_price > vp.app_min_price) THEN round((((vp.min_old_price - vp.app_min_price) / vp.min_old_price) * (100)::numeric), 0)
            ELSE (0)::numeric
        END AS app_discount_percent,
    vp.app_max_discount_pct
   FROM (((products p
     JOIN variant_prices vp ON ((vp.product_id = p.id)))
     LEFT JOIN categories c ON ((c.id = p.category_id)))
     LEFT JOIN product_images pi ON ((pi.product_id = p.id)))
  WHERE (p.is_active = true)
  GROUP BY p.id, p.title, p.author, p.description, p.cover_url, p.category_id, c.name, c.slug, p.isbn, p.keywords, p.type, vp.country_id, vp.country_code, vp.currency, vp.currency_symbol, vp.min_price, vp.max_price, vp.min_old_price, vp.max_discount_pct, vp.variant_count, p.created_at, p.is_bundle, vp.app_min_price, vp.app_max_price, vp.app_max_discount_pct;

-- ── 7. The dashboard: save an offer with its targets in one go, and see what a draft would do ────────────────────────────

CREATE OR REPLACE FUNCTION public.save_discount_offer(
  p_id uuid, p_data jsonb, p_product_ids uuid[], p_node_ids uuid[]
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_id uuid := COALESCE(p_id, gen_random_uuid());
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'غير مسموح.';
  END IF;
  IF COALESCE(array_length(p_product_ids, 1), 0) + COALESCE(array_length(p_node_ids, 1), 0) = 0 THEN
    RAISE EXCEPTION 'اختر كتابًا واحدًا على الأقل، أو سلسلة أو تصنيفًا أو قسمًا.';
  END IF;

  INSERT INTO public.discount_offers AS o
    (id, name, kind, value, buy_qty, get_qty, get_discount, same_product_only, include_digital, allow_coupon, channel, country_id, starts_at, ends_at, is_active)
  VALUES (
    v_id,
    btrim(p_data ->> 'name'),
    p_data ->> 'kind',
    NULLIF(p_data ->> 'value', '')::numeric,
    NULLIF(p_data ->> 'buy_qty', '')::smallint,
    NULLIF(p_data ->> 'get_qty', '')::smallint,
    NULLIF(p_data ->> 'get_discount', '')::numeric,
    COALESCE((p_data ->> 'same_product_only')::boolean, true),
    COALESCE((p_data ->> 'include_digital')::boolean, false),
    COALESCE((p_data ->> 'allow_coupon')::boolean, true),
    COALESCE(NULLIF(p_data ->> 'channel', ''), 'all'),
    NULLIF(p_data ->> 'country_id', '')::uuid,
    COALESCE(NULLIF(p_data ->> 'starts_at', '')::timestamptz, now()),
    NULLIF(p_data ->> 'ends_at', '')::timestamptz,
    COALESCE((p_data ->> 'is_active')::boolean, true)
  )
  ON CONFLICT (id) DO UPDATE SET
    name = EXCLUDED.name, kind = EXCLUDED.kind, value = EXCLUDED.value, buy_qty = EXCLUDED.buy_qty, get_qty = EXCLUDED.get_qty,
    get_discount = EXCLUDED.get_discount,
    same_product_only = EXCLUDED.same_product_only, include_digital = EXCLUDED.include_digital, allow_coupon = EXCLUDED.allow_coupon, channel = EXCLUDED.channel,
    country_id = EXCLUDED.country_id, starts_at = EXCLUDED.starts_at, ends_at = EXCLUDED.ends_at, is_active = EXCLUDED.is_active;

  DELETE FROM public.discount_offer_targets WHERE offer_id = v_id;
  INSERT INTO public.discount_offer_targets (offer_id, product_id)
    SELECT v_id, x FROM unnest(COALESCE(p_product_ids, '{}')) AS x GROUP BY x;
  INSERT INTO public.discount_offer_targets (offer_id, node_id)
    SELECT v_id, x FROM unnest(COALESCE(p_node_ids, '{}')) AS x GROUP BY x;

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.save_discount_offer(uuid, jsonb, uuid[], uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_discount_offer(uuid, jsonb, uuid[], uuid[]) TO authenticated;

-- The books a draft covers, with the price each edition has now and the price this offer alone would give it (for the page's
-- live preview), through the same arithmetic function as the views.
CREATE OR REPLACE FUNCTION public.offer_preview(
  p_kind text, p_value numeric, p_product_ids uuid[], p_node_ids uuid[], p_include_digital boolean DEFAULT false
) RETURNS TABLE (
  product_id uuid, title text, cover_url text, variant_id uuid, variant_name text, is_digital boolean,
  list_price numeric, current_price numeric, new_price numeric
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'غير مسموح.';
  END IF;
  RETURN QUERY
  WITH RECURSIVE tree AS (
    SELECT n AS node_id FROM unnest(COALESCE(p_node_ids, '{}')) AS n
    UNION
    SELECT c.id FROM tree t JOIN public.catalog_nodes c ON c.parent_id = t.node_id
  ), covered AS (
    SELECT x AS pid FROM unnest(COALESCE(p_product_ids, '{}')) AS x
    UNION
    SELECT pn.product_id FROM tree t JOIN public.product_nodes pn ON pn.node_id = t.node_id
  )
  SELECT p.id, p.title, p.cover_url, pv.id, pv.variant_name, (pv.variant_type = 'رقمي'),
         b.base, b.cur,
         CASE
           WHEN pv.variant_type = 'رقمي' AND NOT COALESCE(p_include_digital, false) THEN b.cur
           ELSE public.offer_price_from(
                  b.base, b.cur,
                  CASE WHEN p_kind = 'percent' THEN p_value END,
                  CASE WHEN p_kind = 'amount'  THEN p_value END)
         END
    FROM covered cv
    JOIN public.products p ON p.id = cv.pid AND p.is_active
    JOIN public.product_variants pv ON pv.product_id = p.id
    CROSS JOIN LATERAL (SELECT COALESCE(pv.base_price, pv.price) AS base, COALESCE(pv.sale_price, pv.price) AS cur) b
   WHERE b.cur > 0
   ORDER BY p.title, pv.variant_name;
END;
$$;

REVOKE ALL ON FUNCTION public.offer_preview(text, numeric, uuid[], uuid[], boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.offer_preview(text, numeric, uuid[], uuid[], boolean) TO authenticated;

-- Stage 2 of «تعديل الطلب»: the customer changes the BOOKS of his own order (add a book, remove one, change a quantity), together with
-- the delivery details if he wants, in ONE save. Stage 1 (20270101_order_change_requests.sql) already decides WHEN an order may be
-- edited (جديد: by himself; قيد المراجعة / تم التأكيد: after the staff approved; locked from جاري الشحن; never when paid online) and this
-- uses the same gate (`_order_change_caps`), so the two stages can never disagree.
--
-- The customer never writes to `orders` / `order_items` himself. The website's edge function `edit-storefront-order` prices the new
-- cart from the database (the same prices, offers, shipping and coupon rules as `create-storefront-order`) and then calls
-- `apply_order_edit` below, which only the service role may call. In ONE transaction it:
--   • checks the order is his and the gate is open (same codes as stage 1), and that nothing is digital;
--   • checks the stock for the new books counting what this order already holds (its own reservation is released first);
--   • rewrites the order's lines (a line that did not change keeps its row), the bundle contents, the reservation, the totals;
--   • applies the delivery changes (same checks as `customer_edit_order`);
--   • uses up the staff's approval (one approval, one edit) and writes what changed (before / after) on it;
--   • stamps `orders.customer_edited_at` so the staff see that the customer touched the order.
-- Additive only: one nullable column and new functions; `customer_edit_order` keeps its behaviour (it only also stamps the column).

ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS customer_edited_at timestamptz;

-- ── the delivery fields: the same rules as customer_edit_order (kept separate so that function stays exactly as tested) ──
CREATE OR REPLACE FUNCTION public._order_delivery_patch(p_order public.orders, p_patch jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
DECLARE
  v_addr   jsonb := coalesce(p_order.shipping_address, '{}'::jsonb);
  v_new    jsonb := coalesce(p_order.shipping_address, '{}'::jsonb);
  v_before jsonb := '{}'::jsonb;
  v_after  jsonb := '{}'::jsonb;
  k        text;
  v        text;
BEGIN
  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' THEN RAISE EXCEPTION 'BAD_PATCH' USING ERRCODE = '22023'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_patch) AS pk WHERE pk NOT IN ('name', 'phone', 'governorate', 'city', 'street', 'notes')) THEN
    RAISE EXCEPTION 'BAD_FIELD' USING ERRCODE = '22023';
  END IF;
  FOREACH k IN ARRAY ARRAY['name', 'phone', 'governorate', 'city', 'street', 'notes'] LOOP
    IF p_patch ? k THEN
      v := btrim(coalesce(p_patch->>k, ''));
      IF k = 'phone' THEN
        v := regexp_replace(translate(v, '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'), '[\s\-]', '', 'g');
      END IF;
      IF (k = 'name' AND char_length(v) NOT BETWEEN 2 AND 80)
         OR (k = 'phone' AND v !~ '^\+?[0-9]{8,15}$')
         OR (k = 'governorate' AND char_length(v) NOT BETWEEN 2 AND 40)
         OR (k = 'city' AND char_length(v) NOT BETWEEN 2 AND 80)
         OR (k = 'street' AND char_length(v) NOT BETWEEN 3 AND 250)
         OR (k = 'notes' AND char_length(v) > 500) THEN
        RAISE EXCEPTION 'BAD_%', upper(k) USING ERRCODE = '22023';
      END IF;
      IF v IS DISTINCT FROM coalesce(v_addr->>k, '') THEN
        v_before := v_before || jsonb_build_object(k, coalesce(v_addr->>k, ''));
        v_after  := v_after  || jsonb_build_object(k, v);
        v_new    := v_new    || jsonb_build_object(k, v);
      END IF;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('address', v_new, 'before', v_before, 'after', v_after);
END;
$$;

-- ── what the pricing function needs to know about an order (service role only) ──
-- The order's money and place, what the customer may do with it right now, the books it holds (one entry per edition, copies added up),
-- and the coupon it used. `denial` is the short code to refuse with when the gate is closed.
CREATE OR REPLACE FUNCTION public.order_edit_context(p_order_id text, p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order   public.orders;
  v_caps    jsonb;
  v_code    text;
  v_lines   jsonb;
  v_coupon  jsonb;
  v_orphan  boolean;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id AND user_id = p_user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'ORDER_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  v_caps := public._order_change_caps(v_order);
  SELECT upper(c.code) INTO v_code FROM public.countries c WHERE c.id = v_order.country_id;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'variant_id', x.variant_id, 'product_id', x.product_id, 'quantity', x.qty, 'total', x.total, 'is_digital', x.is_digital
         ) ORDER BY x.variant_id), '[]'::jsonb)
    INTO v_lines
    FROM (SELECT oi.variant_id, oi.product_id, sum(oi.quantity)::int AS qty, sum(oi.price_per_item * oi.quantity) AS total, bool_or(oi.is_digital) AS is_digital
            FROM public.order_items oi WHERE oi.order_id = p_order_id AND oi.variant_id IS NOT NULL
           GROUP BY oi.variant_id, oi.product_id) x;
  SELECT EXISTS (SELECT 1 FROM public.order_items oi WHERE oi.order_id = p_order_id AND oi.variant_id IS NULL) INTO v_orphan;

  SELECT to_jsonb(c) - 'user_id' INTO v_coupon FROM (
    SELECT id, code, type, value, min_order, product_id FROM public.coupons WHERE id = v_order.coupon_id
  ) c;

  RETURN jsonb_build_object(
    'order', jsonb_build_object(
      'id', v_order.id, 'status', v_order.status, 'country_id', v_order.country_id, 'country_code', v_code,
      'shipping_address', coalesce(v_order.shipping_address, '{}'::jsonb), 'shipping_cost', v_order.shipping_cost,
      'discount_amount', v_order.discount_amount, 'total_price', v_order.total_price, 'coupon_id', v_order.coupon_id,
      'inventory_reserved', v_order.inventory_reserved, 'inventory_finalized', v_order.inventory_finalized),
    'caps', v_caps,
    'denial', CASE WHEN (v_caps->>'can_edit_now')::boolean THEN NULL ELSE public._order_change_denial(v_caps, 'edit') END,
    'lines', v_lines,
    'has_orphan_line', v_orphan,
    'coupon', v_coupon
  );
END;
$$;

-- ── apply (or just check, p_dry) a customer's change of his order's books and delivery details ──
-- p_lines: the cart AS PRICED by the edge function [{variant_id, product_id, quantity, price_per_item}] (a free copy is its own line,
-- price 0), exactly the shape create_order_with_stock_deduction takes. p_shipping / p_discount / p_coupon_id: what the same function
-- worked out for the new cart. p_patch: the delivery fields that changed (may be {}).
CREATE OR REPLACE FUNCTION public.apply_order_edit(
  p_order_id  text,
  p_user_id   uuid,
  p_lines     jsonb,
  p_patch     jsonb,
  p_shipping  numeric,
  p_discount  numeric,
  p_coupon_id uuid,
  p_dry       boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order     public.orders;
  v_caps      jsonb;
  v_patch     jsonb := NULL;
  r           record;
  v_info      record;
  v_net       integer;
  v_own       integer;
  v_old_key   jsonb;
  v_new_key   jsonb;
  v_before    jsonb;
  v_after     jsonb;
  v_keep      uuid[] := ARRAY[]::uuid[];
  v_item_id   uuid;
  v_changed   boolean;
  v_expect    integer;
  v_rows      integer;
  v_subtotal  numeric;
  v_total     numeric;
  v_ship      numeric := coalesce(p_shipping, 0);
  v_disc      numeric := coalesce(p_discount, 0);
BEGIN
  IF p_user_id IS NULL THEN RAISE EXCEPTION 'NOT_SIGNED_IN' USING ERRCODE = '28000'; END IF;
  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) NOT BETWEEN 1 AND 60 THEN
    RAISE EXCEPTION 'BAD_ITEMS' USING ERRCODE = '22023';
  END IF;
  IF v_ship < 0 OR v_disc < 0 THEN RAISE EXCEPTION 'BAD_ITEMS' USING ERRCODE = '22023'; END IF;
  -- the activity log names the customer (the audit triggers read auth.uid(); the service role has none)
  PERFORM set_config('request.jwt.claim.sub', p_user_id::text, true);

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id AND user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ORDER_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  v_caps := public._order_change_caps(v_order);
  IF NOT (v_caps->>'can_edit_now')::boolean THEN
    RAISE EXCEPTION '%', public._order_change_denial(v_caps, 'edit') USING ERRCODE = 'P0001';
  END IF;
  -- only a paper order whose books are held for it can have its books changed
  IF NOT coalesce(v_order.inventory_reserved, false) OR coalesce(v_order.inventory_finalized, false)
     OR EXISTS (SELECT 1 FROM public.order_items oi WHERE oi.order_id = p_order_id AND (oi.is_digital OR oi.variant_id IS NULL)) THEN
    RAISE EXCEPTION 'ITEMS_LOCKED' USING ERRCODE = 'P0001';
  END IF;

  -- every line: a real edition of a paper book, sensible numbers
  FOR r IN
    SELECT (e->>'variant_id')::uuid AS variant_id, (e->>'product_id')::uuid AS product_id,
           (e->>'quantity')::int AS qty, (e->>'price_per_item')::numeric AS price
      FROM jsonb_array_elements(p_lines) e
  LOOP
    IF r.variant_id IS NULL OR r.product_id IS NULL OR r.qty IS NULL OR r.qty < 1 OR r.qty > 99 OR r.price IS NULL OR r.price < 0 THEN
      RAISE EXCEPTION 'BAD_ITEMS' USING ERRCODE = '22023';
    END IF;
    SELECT pv.variant_type, p.is_active, p.title INTO v_info
      FROM public.product_variants pv JOIN public.products p ON p.id = pv.product_id
     WHERE pv.id = r.variant_id AND pv.product_id = r.product_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'ITEM_NOT_FOUND' USING ERRCODE = 'P0001'; END IF;
    IF v_info.variant_type = 'رقمي' THEN RAISE EXCEPTION 'DIGITAL_ITEM' USING ERRCODE = 'P0001'; END IF;
  END LOOP;

  -- a book that is no longer on sale may stay in the order as it is, but not be added or increased
  FOR r IN
    SELECT n.variant_id, n.qty AS new_qty, coalesce(o.qty, 0) AS old_qty, p.title
      FROM (SELECT (e->>'variant_id')::uuid AS variant_id, sum((e->>'quantity')::int)::int AS qty
              FROM jsonb_array_elements(p_lines) e GROUP BY 1) n
      JOIN public.product_variants pv ON pv.id = n.variant_id
      JOIN public.products p ON p.id = pv.product_id
      LEFT JOIN (SELECT oi.variant_id, sum(oi.quantity)::int AS qty FROM public.order_items oi WHERE oi.order_id = p_order_id GROUP BY 1) o
             ON o.variant_id = n.variant_id
     WHERE NOT p.is_active AND n.qty > coalesce(o.qty, 0)
  LOOP
    RAISE EXCEPTION 'كتاب «%» لم يعد متاحًا للطلب.', r.title USING ERRCODE = 'P0001';
  END LOOP;

  IF p_patch IS NOT NULL AND jsonb_typeof(p_patch) = 'object' AND p_patch <> '{}'::jsonb THEN
    v_patch := public._order_delivery_patch(v_order, p_patch);
    IF v_patch->'after' = '{}'::jsonb THEN v_patch := NULL; END IF;
  END IF;

  -- is anything different at all? (the lines, compared as edition + unit price + copies)
  SELECT coalesce(jsonb_agg(jsonb_build_array(t.variant_id, t.price, t.qty) ORDER BY t.variant_id, t.price), '[]'::jsonb) INTO v_new_key
    FROM (SELECT (e->>'variant_id')::uuid AS variant_id, (e->>'price_per_item')::numeric AS price, sum((e->>'quantity')::int)::int AS qty
            FROM jsonb_array_elements(p_lines) e GROUP BY 1, 2) t;
  SELECT coalesce(jsonb_agg(jsonb_build_array(t.variant_id, t.price, t.qty) ORDER BY t.variant_id, t.price), '[]'::jsonb) INTO v_old_key
    FROM (SELECT oi.variant_id, oi.price_per_item AS price, sum(oi.quantity)::int AS qty
            FROM public.order_items oi WHERE oi.order_id = p_order_id GROUP BY 1, 2) t;
  IF v_new_key = v_old_key AND v_patch IS NULL THEN RETURN jsonb_build_object('changed', false); END IF;

  -- bundles keep their books frozen until the commit, so the books checked are the books reserved
  PERFORM 1 FROM public.bundle_items bi
   WHERE bi.bundle_variant_id IN (SELECT (e->>'variant_id')::uuid FROM jsonb_array_elements(p_lines) e) FOR SHARE;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_lines) e
      JOIN public.product_variants pv ON pv.id = (e->>'variant_id')::uuid
      JOIN public.products p ON p.id = pv.product_id AND p.is_bundle
     WHERE NOT EXISTS (SELECT 1 FROM public.bundle_items bi WHERE bi.bundle_variant_id = pv.id)
  ) THEN
    RAISE EXCEPTION 'هذه المجموعة غير متاحة حاليًا. يرجى التواصل مع الدار.' USING ERRCODE = 'P0001';
  END IF;

  -- stock: what the new books need against what is free PLUS what this order already holds
  FOR r IN
    WITH lines AS (
      SELECT (e->>'variant_id')::uuid AS variant_id, (e->>'product_id')::uuid AS product_id, sum((e->>'quantity')::int)::int AS quantity
        FROM jsonb_array_elements(p_lines) e GROUP BY 1, 2
    ), demand AS (
      SELECT l.product_id, l.variant_id, l.quantity, NULL::text AS bundle_title
        FROM lines l JOIN public.products p ON p.id = l.product_id WHERE NOT coalesce(p.is_bundle, false)
      UNION ALL
      SELECT bi.component_product_id, bi.component_variant_id, bi.quantity * l.quantity, p.title
        FROM lines l JOIN public.products p ON p.id = l.product_id AND p.is_bundle
        JOIN public.bundle_items bi ON bi.bundle_variant_id = l.variant_id
    )
    SELECT d.product_id, d.variant_id, sum(d.quantity)::int AS need,
           string_agg(DISTINCT d.bundle_title, '، ') AS bundle_titles,
           (SELECT pr.title FROM public.products pr WHERE pr.id = d.product_id) AS book_title
      FROM demand d GROUP BY d.product_id, d.variant_id ORDER BY d.variant_id
  LOOP
    SELECT greatest(coalesce(pi.stock, 0) - coalesce(pi.reserved_stock, 0), 0) INTO v_net
      FROM public.product_inventory pi
     WHERE pi.variant_id = r.variant_id AND pi.product_id = r.product_id
       AND (v_order.country_id IS NULL OR pi.country_id = v_order.country_id)
     ORDER BY pi.country_id LIMIT 1 FOR UPDATE;
    IF NOT FOUND THEN
      IF r.bundle_titles IS NULL THEN RAISE EXCEPTION 'لا يوجد مخزون مسجل لكتاب «%». يرجى التواصل مع الدار.', r.book_title USING ERRCODE = 'P0001'; END IF;
      RAISE EXCEPTION 'لا يوجد مخزون مسجل لكتاب «%» ضمن «%». يرجى التواصل مع الدار.', r.book_title, r.bundle_titles USING ERRCODE = 'P0001';
    END IF;
    SELECT coalesce(sum(l.quantity), 0)::int INTO v_own FROM public.order_inventory_lines(p_order_id) l
     WHERE l.variant_id = r.variant_id AND l.product_id = r.product_id;
    IF v_net + v_own < r.need THEN
      IF r.bundle_titles IS NULL THEN
        RAISE EXCEPTION 'الكمية المطلوبة من «%» (%) غير متوفرة. المتاح حاليًا: % نسخة.', r.book_title, r.need, v_net + v_own USING ERRCODE = 'P0001';
      END IF;
      RAISE EXCEPTION 'الكمية المطلوبة من «%» ضمن «%» (%) غير متوفرة. المتاح حاليًا: % نسخة.', r.book_title, r.bundle_titles, r.need, v_net + v_own USING ERRCODE = 'P0001';
    END IF;
  END LOOP;

  IF p_dry THEN RETURN jsonb_build_object('ok', true); END IF;

  -- ── the order's books before (one entry per edition) ──
  SELECT coalesce(jsonb_agg(jsonb_build_object('variant_id', x.variant_id, 'product_id', x.product_id, 'title', x.title,
           'variant_name', x.variant_name, 'quantity', x.qty, 'total', x.total) ORDER BY x.title, x.variant_id), '[]'::jsonb)
    INTO v_before
    FROM (SELECT oi.variant_id, oi.product_id, p.title, pv.variant_name, sum(oi.quantity)::int AS qty, sum(oi.price_per_item * oi.quantity) AS total
            FROM public.order_items oi JOIN public.products p ON p.id = oi.product_id
            LEFT JOIN public.product_variants pv ON pv.id = oi.variant_id
           WHERE oi.order_id = p_order_id GROUP BY oi.variant_id, oi.product_id, p.title, pv.variant_name) x;

  -- ── give back what this order held ──
  SELECT count(*) INTO v_expect FROM public.order_inventory_lines(p_order_id);
  UPDATE public.product_inventory pi
     SET reserved_stock = pi.reserved_stock - l.quantity, updated_at = now()
    FROM public.order_inventory_lines(p_order_id) l
   WHERE pi.variant_id = l.variant_id AND pi.product_id = l.product_id
     AND (v_order.country_id IS NULL OR pi.country_id = v_order.country_id)
     AND pi.reserved_stock >= l.quantity;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_order.country_id IS NOT NULL AND v_rows <> v_expect THEN
    RAISE EXCEPTION 'RESERVATION_MISMATCH' USING ERRCODE = 'P0001';
  END IF;

  -- ── rewrite the lines: a line that did not change keeps its row; the rest is added or removed ──
  FOR r IN
    SELECT (e->>'variant_id')::uuid AS variant_id, (e->>'product_id')::uuid AS product_id,
           (e->>'quantity')::int AS qty, (e->>'price_per_item')::numeric AS price
      FROM jsonb_array_elements(p_lines) e
  LOOP
    v_item_id := NULL;
    SELECT oi.id INTO v_item_id FROM public.order_items oi
     WHERE oi.order_id = p_order_id AND oi.variant_id = r.variant_id AND oi.price_per_item = r.price AND NOT (oi.id = ANY (v_keep))
     ORDER BY oi.id LIMIT 1;
    IF v_item_id IS NOT NULL THEN
      UPDATE public.order_items SET quantity = r.qty WHERE id = v_item_id AND quantity <> r.qty;
    ELSE
      INSERT INTO public.order_items (order_id, product_id, variant_id, quantity, price_per_item, discount_per_item, is_digital)
      VALUES (p_order_id, r.product_id, r.variant_id, r.qty, r.price, 0, false)
      RETURNING id INTO v_item_id;
    END IF;
    v_keep := v_keep || v_item_id;
    -- a bundle line carries its books (copied from the bundle as it is now)
    IF EXISTS (SELECT 1 FROM public.products p WHERE p.id = r.product_id AND p.is_bundle) THEN
      DELETE FROM public.order_item_components WHERE order_item_id = v_item_id;
      INSERT INTO public.order_item_components (order_item_id, product_id, variant_id, quantity, title, variant_name)
      SELECT v_item_id, bi.component_product_id, bi.component_variant_id, bi.quantity * r.qty, cp.title, cv.variant_name
        FROM public.bundle_items bi
        JOIN public.products cp ON cp.id = bi.component_product_id
        JOIN public.product_variants cv ON cv.id = bi.component_variant_id
       WHERE bi.bundle_variant_id = r.variant_id
       ORDER BY bi.sort_order;
    END IF;
  END LOOP;
  DELETE FROM public.order_items WHERE order_id = p_order_id AND NOT (id = ANY (v_keep));

  -- ── hold the new books ──
  UPDATE public.product_inventory pi
     SET reserved_stock = coalesce(pi.reserved_stock, 0) + l.quantity, updated_at = now()
    FROM public.order_inventory_lines(p_order_id) l
   WHERE pi.variant_id = l.variant_id AND pi.product_id = l.product_id
     AND (v_order.country_id IS NULL OR pi.country_id = v_order.country_id);

  SELECT coalesce(jsonb_agg(jsonb_build_object('variant_id', x.variant_id, 'product_id', x.product_id, 'title', x.title,
           'variant_name', x.variant_name, 'quantity', x.qty, 'total', x.total) ORDER BY x.title, x.variant_id), '[]'::jsonb)
    INTO v_after
    FROM (SELECT oi.variant_id, oi.product_id, p.title, pv.variant_name, sum(oi.quantity)::int AS qty, sum(oi.price_per_item * oi.quantity) AS total
            FROM public.order_items oi JOIN public.products p ON p.id = oi.product_id
            LEFT JOIN public.product_variants pv ON pv.id = oi.variant_id
           WHERE oi.order_id = p_order_id GROUP BY oi.variant_id, oi.product_id, p.title, pv.variant_name) x;

  SELECT coalesce(sum(oi.price_per_item * oi.quantity), 0) INTO v_subtotal FROM public.order_items oi WHERE oi.order_id = p_order_id;
  v_total := v_subtotal - v_disc + v_ship;
  IF v_total < 0 THEN RAISE EXCEPTION 'BAD_ITEMS' USING ERRCODE = '22023'; END IF;

  UPDATE public.orders
     SET shipping_address   = CASE WHEN v_patch IS NULL THEN shipping_address ELSE v_patch->'address' END,
         notes              = CASE WHEN v_patch IS NOT NULL AND (v_patch->'after') ? 'notes' THEN nullif(v_patch->'after'->>'notes', '') ELSE notes END,
         shipping_cost      = v_ship,
         discount_amount    = v_disc,
         coupon_id          = p_coupon_id,
         total_price        = v_total,
         customer_edited_at = now()
   WHERE id = p_order_id;

  -- the approval is used up (one approval, one edit) and keeps what changed
  v_changed := v_new_key <> v_old_key;
  UPDATE public.order_change_requests
     SET status = 'used', used_at = now(),
         changes = jsonb_build_object('before', coalesce(v_patch->'before', '{}'::jsonb), 'after', coalesce(v_patch->'after', '{}'::jsonb))
                   || CASE WHEN v_changed THEN jsonb_build_object('items', jsonb_build_object('before', v_before, 'after', v_after)) ELSE '{}'::jsonb END
                   || CASE WHEN v_ship IS DISTINCT FROM v_order.shipping_cost
                           THEN jsonb_build_object('shipping', jsonb_build_object('before', v_order.shipping_cost, 'after', v_ship, 'total_after', v_total))
                           ELSE '{}'::jsonb END
                   || jsonb_build_object('totals', jsonb_build_object('before', v_order.total_price, 'after', v_total))
   WHERE order_id = p_order_id AND status = 'approved' AND expires_at > now();

  RETURN jsonb_build_object('changed', true, 'total_price', v_total, 'shipping_cost', v_ship, 'discount_amount', v_disc);
END;
$$;

-- ── the delivery-only edit (stage 1) also stamps the order, so the staff see every customer edit the same way ──
-- Identical to the function from 20270101_order_change_requests.sql except for the one assignment marked below.
CREATE OR REPLACE FUNCTION public.customer_edit_order(p_order_id text, p_patch jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid      uuid := auth.uid();
  v_order    public.orders;
  v_caps     jsonb;
  v_addr     jsonb;
  v_new      jsonb;
  v_before   jsonb := '{}'::jsonb;
  v_after    jsonb := '{}'::jsonb;
  k          text;
  v          text;
  v_ship     numeric;
  v_total    numeric;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'NOT_SIGNED_IN' USING ERRCODE = '28000'; END IF;
  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' THEN RAISE EXCEPTION 'BAD_PATCH' USING ERRCODE = '22023'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_patch) AS pk WHERE pk NOT IN ('name', 'phone', 'governorate', 'city', 'street', 'notes')) THEN
    RAISE EXCEPTION 'BAD_FIELD' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id AND user_id = v_uid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ORDER_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  v_caps := public._order_change_caps(v_order);
  IF NOT (v_caps->>'can_edit_now')::boolean THEN
    RAISE EXCEPTION '%', public._order_change_denial(v_caps, 'edit') USING ERRCODE = 'P0001';
  END IF;

  v_addr := coalesce(v_order.shipping_address, '{}'::jsonb);
  v_new := v_addr;
  FOREACH k IN ARRAY ARRAY['name', 'phone', 'governorate', 'city', 'street', 'notes'] LOOP
    IF p_patch ? k THEN
      v := btrim(coalesce(p_patch->>k, ''));
      IF k = 'phone' THEN
        v := regexp_replace(translate(v, '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'), '[\s\-]', '', 'g');
      END IF;
      IF (k = 'name' AND char_length(v) NOT BETWEEN 2 AND 80)
         OR (k = 'phone' AND v !~ '^\+?[0-9]{8,15}$')
         OR (k = 'governorate' AND char_length(v) NOT BETWEEN 2 AND 40)
         OR (k = 'city' AND char_length(v) NOT BETWEEN 2 AND 80)
         OR (k = 'street' AND char_length(v) NOT BETWEEN 3 AND 250)
         OR (k = 'notes' AND char_length(v) > 500) THEN
        RAISE EXCEPTION 'BAD_%', upper(k) USING ERRCODE = '22023';
      END IF;
      IF v IS DISTINCT FROM coalesce(v_addr->>k, '') THEN
        v_before := v_before || jsonb_build_object(k, coalesce(v_addr->>k, ''));
        v_after  := v_after  || jsonb_build_object(k, v);
        v_new    := v_new    || jsonb_build_object(k, v);
      END IF;
    END IF;
  END LOOP;

  IF v_after = '{}'::jsonb THEN RETURN jsonb_build_object('changed', false); END IF;

  v_ship  := v_order.shipping_cost;
  v_total := v_order.total_price;
  IF v_after ? 'governorate' THEN
    v_ship  := public._order_shipping_for(v_order, v_after->>'governorate');
    v_total := v_total - coalesce(v_order.shipping_cost, 0) + v_ship;
  END IF;

  UPDATE public.orders
     SET shipping_address   = v_new,
         notes              = CASE WHEN v_after ? 'notes' THEN nullif(v_after->>'notes', '') ELSE notes END,
         shipping_cost      = v_ship,
         total_price        = v_total,
         customer_edited_at = now()                       -- ← the one added line
   WHERE id = p_order_id;

  -- the approval is used up (one approval, one edit)
  UPDATE public.order_change_requests
     SET status = 'used', used_at = now(),
         changes = jsonb_build_object('before', v_before, 'after', v_after)
                   || CASE WHEN v_ship IS DISTINCT FROM v_order.shipping_cost
                           THEN jsonb_build_object('shipping', jsonb_build_object('before', v_order.shipping_cost, 'after', v_ship, 'total_after', v_total))
                           ELSE '{}'::jsonb END
   WHERE order_id = p_order_id AND status = 'approved' AND expires_at > now();

  RETURN jsonb_build_object('changed', true, 'shipping_cost', v_ship, 'total_price', v_total);
END;
$$;

-- who may call what: the edge function (service role) the two new ones, nobody else; the helper nobody
REVOKE ALL ON FUNCTION public._order_delivery_patch(public.orders, jsonb)                                           FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.order_edit_context(text, uuid)                                                        FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.apply_order_edit(text, uuid, jsonb, jsonb, numeric, numeric, uuid, boolean)          FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.order_edit_context(text, uuid)                                                     TO service_role;
GRANT EXECUTE ON FUNCTION public.apply_order_edit(text, uuid, jsonb, jsonb, numeric, numeric, uuid, boolean)       TO service_role;

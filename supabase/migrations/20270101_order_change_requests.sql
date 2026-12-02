-- A customer's own changes to an order («تعديل الطلب») and the staff's approval of them («موافقات التغييرات»).
--
-- The rules by the order's status (what the dashboard calls it):
--   جديد                          the customer edits by himself
--   قيد المراجعة / تم التأكيد      editing needs a request that the staff approve first (the approval opens a 24-hour
--                                 window for ONE edit of the same order, same number)
--   جاري الشحن                    locked: no edit
--   تم التوصيل / ملغي / مرتجع      closed
-- Cancelling is never done by the customer himself: the order card shows «إلغاء الطلب» as a way to contact the shop on WhatsApp,
-- from «جديد» until shipping starts (the apps read `cancel_by_contact`).
-- An order paid or to be paid online (anything but cash on delivery) cannot be edited by the customer whatever its status.
--
-- Additive: one new table, helpers and RPCs. The customer still cannot write to `orders` himself: every change goes through
-- the SECURITY DEFINER functions below, which check that the order is his and what its status allows.

CREATE TABLE IF NOT EXISTS public.order_change_requests (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id      text        NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  user_id       uuid        NOT NULL,
  status        text        NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending', 'approved', 'rejected', 'used', 'cancelled', 'expired')),
  message       text        NOT NULL CHECK (char_length(message) BETWEEN 3 AND 500),
  order_status  text        NOT NULL,                  -- the order's status when it was asked
  requested_at  timestamptz NOT NULL DEFAULT clock_timestamp(),   -- the real moment (several requests in one transaction still sort)
  decided_at    timestamptz,
  decided_by    uuid,
  decision_note text        CHECK (decision_note IS NULL OR char_length(decision_note) <= 300),
  expires_at    timestamptz,                           -- approved: the customer may edit until then
  used_at       timestamptz,
  changes       jsonb                                  -- what the customer changed (before / after)
);

-- one open request per order (pending, or approved and not used yet)
CREATE UNIQUE INDEX IF NOT EXISTS order_change_requests_one_open
  ON public.order_change_requests (order_id) WHERE status IN ('pending', 'approved');
CREATE INDEX IF NOT EXISTS order_change_requests_status_idx ON public.order_change_requests (status, requested_at DESC);
CREATE INDEX IF NOT EXISTS order_change_requests_user_idx   ON public.order_change_requests (user_id);

ALTER TABLE public.order_change_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS order_change_requests_own_read ON public.order_change_requests;
CREATE POLICY order_change_requests_own_read ON public.order_change_requests
  FOR SELECT TO authenticated USING (user_id = auth.uid());

DROP POLICY IF EXISTS order_change_requests_staff_read ON public.order_change_requests;
CREATE POLICY order_change_requests_staff_read ON public.order_change_requests
  FOR SELECT TO authenticated USING (public.is_admin());

REVOKE ALL ON public.order_change_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.order_change_requests TO authenticated;

-- who changed what shows in «سجل النشاط»; the customer sees the decision at once
DROP TRIGGER IF EXISTS trg_audit_order_change_requests ON public.order_change_requests;
CREATE TRIGGER trg_audit_order_change_requests
  AFTER INSERT OR UPDATE OR DELETE ON public.order_change_requests
  FOR EACH ROW EXECUTE FUNCTION public.fn_audit_log_trigger();

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'order_change_requests') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.order_change_requests;
  END IF;
END $$;

-- ── which stage an order is in ──────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.order_change_stage(p_status text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_status = 'جديد'                              THEN 'open'      -- the customer edits by himself
    WHEN p_status IN ('قيد المراجعة', 'تم التأكيد')      THEN 'approval'  -- editing needs the staff's approval
    WHEN p_status = 'جاري الشحن'                        THEN 'locked'    -- shipping has started
    ELSE 'closed'                                                         -- delivered, cancelled, returned (or unknown)
  END
$$;

-- ── what the customer may do with one order right now ───────────────────────
CREATE OR REPLACE FUNCTION public._order_change_caps(p_order public.orders)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_provider    text;
  v_stage       text := public.order_change_stage(p_order.status);
  v_online      boolean;
  v_req         public.order_change_requests;
  v_count       integer;
  v_live        boolean := false;
  v_can_edit    boolean := false;
  v_can_request boolean := false;
BEGIN
  SELECT pm.provider INTO v_provider FROM public.payment_methods pm WHERE pm.id = p_order.payment_method_id;
  -- only cash on delivery is the customer's to change; paid or online-paid orders are settled with the staff
  v_online := lower(coalesce(v_provider, '')) NOT IN ('cash on delivery', 'cod') OR p_order.payment_status = 'مدفوع';

  SELECT * INTO v_req FROM public.order_change_requests r WHERE r.order_id = p_order.id ORDER BY r.requested_at DESC LIMIT 1;
  SELECT count(*) INTO v_count FROM public.order_change_requests r WHERE r.order_id = p_order.id;
  IF v_req.id IS NOT NULL AND v_req.status = 'approved' AND v_req.expires_at > now() THEN v_live := true; END IF;

  IF NOT v_online THEN
    IF v_stage = 'open' THEN
      v_can_edit := true;
    ELSIF v_stage = 'approval' THEN
      v_can_edit := v_live;
      v_can_request := NOT v_live AND coalesce(v_req.status, '') <> 'pending' AND v_count < 3;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'stage', v_stage,
    'online_locked', v_online,
    -- «إلغاء الطلب» is a way to reach the shop (WhatsApp) while shipping has not started, for every kind of payment
    'cancel_by_contact', v_stage IN ('open', 'approval'),
    'can_edit_now', v_can_edit,
    'can_request', v_can_request,
    'requests_left', greatest(0, 3 - v_count),
    'request', CASE WHEN v_req.id IS NULL THEN NULL ELSE jsonb_build_object(
      'id', v_req.id,
      'status', CASE WHEN v_req.status = 'approved' AND v_req.expires_at <= now() THEN 'expired' ELSE v_req.status END,
      'message', v_req.message,
      'decision_note', v_req.decision_note,
      'requested_at', v_req.requested_at,
      'decided_at', v_req.decided_at,
      'expires_at', v_req.expires_at
    ) END
  );
END;
$$;

-- the short code the apps turn into a sentence when something is refused
CREATE OR REPLACE FUNCTION public._order_change_denial(p_caps jsonb, p_action text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN (p_caps->>'online_locked')::boolean THEN 'ONLINE_LOCKED'
    WHEN p_caps->>'stage' = 'locked' THEN 'SHIPPING_STARTED'
    WHEN p_caps->>'stage' = 'closed' THEN 'ORDER_CLOSED'
    WHEN p_action = 'edit' THEN 'NEEDS_APPROVAL'
    WHEN p_action = 'request' AND p_caps->>'stage' = 'open' THEN 'EDIT_DIRECTLY'
    WHEN p_action = 'request' AND p_caps->'request'->>'status' = 'pending' THEN 'REQUEST_OPEN'
    WHEN p_action = 'request' AND (p_caps->>'requests_left')::integer <= 0 THEN 'REQUEST_LIMIT'
    ELSE 'NOT_ALLOWED'
  END
$$;

-- ── the shipping the order would cost for a governorate (the items do not change) ─
CREATE OR REPLACE FUNCTION public._order_shipping_for(p_order public.orders, p_governorate text)
RETURNS numeric
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_code    text;
  v_weight  numeric;
  v_flat    numeric;
  v_company uuid;
  v_rate    numeric;
  v_gov     text := btrim(coalesce(p_governorate, ''));
BEGIN
  -- free shipping stays free (the items, so the total they make, are the same)
  IF coalesce(p_order.shipping_cost, 0) <= 0 THEN RETURN coalesce(p_order.shipping_cost, 0); END IF;
  SELECT upper(c.code) INTO v_code FROM public.countries c WHERE c.id = p_order.country_id;
  IF v_code IS NOT NULL AND v_code <> 'EG' THEN RETURN p_order.shipping_cost; END IF;

  -- the same rule as the order itself: the heaviest matching row of the default company for this governorate, else the flat rate
  SELECT coalesce(sum(CASE WHEN coalesce(pv.weight_kg, 0) > 0 THEN pv.weight_kg ELSE 0.3 END * oi.quantity), 0)
    INTO v_weight
    FROM public.order_items oi
    JOIN public.product_variants pv ON pv.id = oi.variant_id
   WHERE oi.order_id = p_order.id AND NOT oi.is_digital;

  SELECT nullif(ss.default_shipping_cost, 0), ss.default_shipping_company_id
    INTO v_flat, v_company
    FROM public.store_settings ss ORDER BY ss.updated_at DESC LIMIT 1;
  v_flat := coalesce(v_flat, 45);

  IF v_company IS NOT NULL AND v_gov <> '' THEN
    SELECT sr.price INTO v_rate
      FROM public.shipping_rates sr
     WHERE sr.shipping_company_id = v_company
       AND sr.governorate = v_gov
       AND sr.is_active
       AND sr.weight_from_kg <= v_weight
       AND (sr.weight_to_kg IS NULL OR sr.weight_to_kg >= v_weight)
     ORDER BY sr.weight_from_kg DESC
     LIMIT 1;
  END IF;
  RETURN coalesce(v_rate, v_flat);
END;
$$;

-- ── customer: what may I do with my orders (all of them, or the ones asked for) ──
CREATE OR REPLACE FUNCTION public.customer_order_actions(p_order_ids text[] DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN '{}'::jsonb; END IF;
  RETURN coalesce((
    SELECT jsonb_object_agg(o.id, public._order_change_caps(o))
      FROM public.orders o
     WHERE o.user_id = auth.uid() AND (p_order_ids IS NULL OR o.id = ANY (p_order_ids))
  ), '{}'::jsonb);
END;
$$;

-- ── customer: what the shipping would be for a governorate (to show before saving) ──
CREATE OR REPLACE FUNCTION public.customer_order_shipping_quote(p_order_id text, p_governorate text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders;
  v_ship  numeric;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_SIGNED_IN' USING ERRCODE = '28000'; END IF;
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id AND user_id = auth.uid();
  IF NOT FOUND THEN RAISE EXCEPTION 'ORDER_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  v_ship := public._order_shipping_for(v_order, p_governorate);
  RETURN jsonb_build_object('shipping_cost', v_ship, 'total_price', v_order.total_price - coalesce(v_order.shipping_cost, 0) + v_ship);
END;
$$;

-- ── customer: edit the delivery details of my order ─────────────────────────
-- Allowed when the order is «جديد», or when the staff approved a request that has not run out or been used.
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
     SET shipping_address = v_new,
         notes            = CASE WHEN v_after ? 'notes' THEN nullif(v_after->>'notes', '') ELSE notes END,
         shipping_cost    = v_ship,
         total_price      = v_total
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

-- ── customer: ask the staff to let me change an order ───────────────────────
CREATE OR REPLACE FUNCTION public.request_order_change(p_order_id text, p_message text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders;
  v_caps  jsonb;
  v_msg   text := btrim(coalesce(p_message, ''));
  v_id    uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_SIGNED_IN' USING ERRCODE = '28000'; END IF;
  IF char_length(v_msg) NOT BETWEEN 3 AND 500 THEN RAISE EXCEPTION 'BAD_MESSAGE' USING ERRCODE = '22023'; END IF;
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id AND user_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ORDER_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  -- an approval whose 24 hours ran out no longer holds the order's one open place
  UPDATE public.order_change_requests SET status = 'expired'
   WHERE order_id = p_order_id AND status = 'approved' AND expires_at <= now();
  v_caps := public._order_change_caps(v_order);
  IF NOT (v_caps->>'can_request')::boolean THEN
    RAISE EXCEPTION '%', public._order_change_denial(v_caps, 'request') USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.order_change_requests (order_id, user_id, message, order_status)
  VALUES (p_order_id, auth.uid(), v_msg, v_order.status)
  RETURNING id INTO v_id;
  RETURN v_id;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'REQUEST_OPEN' USING ERRCODE = 'P0001';
END;
$$;

-- ── customer: take back a request that was not answered yet ─────────────────
CREATE OR REPLACE FUNCTION public.withdraw_order_change(p_request_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_SIGNED_IN' USING ERRCODE = '28000'; END IF;
  UPDATE public.order_change_requests
     SET status = 'cancelled', decided_at = now(), decision_note = 'العميل سحب الطلب'
   WHERE id = p_request_id AND user_id = auth.uid() AND status = 'pending';
  IF NOT FOUND THEN RAISE EXCEPTION 'REQUEST_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
END;
$$;

-- ── staff: approve or refuse a request ──────────────────────────────────────
CREATE OR REPLACE FUNCTION public.resolve_order_change(p_request_id uuid, p_approve boolean, p_note text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_req    public.order_change_requests;
  v_order  public.orders;
  v_note   text := nullif(btrim(coalesce(p_note, '')), '');
  v_expiry timestamptz := now() + interval '24 hours';
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501'; END IF;
  IF v_note IS NOT NULL AND char_length(v_note) > 300 THEN RAISE EXCEPTION 'BAD_NOTE' USING ERRCODE = '22023'; END IF;

  SELECT * INTO v_req FROM public.order_change_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'REQUEST_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  IF v_req.status <> 'pending' THEN RAISE EXCEPTION 'REQUEST_ALREADY_DECIDED' USING ERRCODE = 'P0001'; END IF;
  SELECT * INTO v_order FROM public.orders WHERE id = v_req.order_id FOR UPDATE;

  -- the order moved on while the request waited: it cannot be approved any more
  IF public.order_change_stage(v_order.status) <> 'approval' THEN
    UPDATE public.order_change_requests
       SET status = 'cancelled', decided_at = now(), decided_by = auth.uid(), decision_note = 'تغيّرت حالة الطلب قبل الرد'
     WHERE id = p_request_id;
    RAISE EXCEPTION 'ORDER_MOVED_ON' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.order_change_requests
     SET status = CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
         decided_at = now(), decided_by = auth.uid(), decision_note = v_note,
         expires_at = CASE WHEN p_approve THEN v_expiry ELSE NULL END
   WHERE id = p_request_id;

  -- tell the customer (a phone that has the app); never blocks the decision
  BEGIN
    IF v_order.user_id IS NOT NULL THEN
      PERFORM public.push_enqueue(
        v_order.user_id, 'order', 'orders', 'change:' || p_request_id::text || ':' || CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
        CASE WHEN p_approve THEN 'تمت الموافقة على تعديل طلبك ✅' ELSE 'تعذّرت الموافقة على تعديل طلبك' END,
        CASE WHEN p_approve THEN 'تقدر تعدّل طلبك الآن خلال 24 ساعة (' || v_order.id || ')'
             ELSE 'لم نتمكن من الموافقة على التعديل. تقدر تتواصل معنا لإلغاء الطلب لو حابب (' || v_order.id || ')' END,
        CASE WHEN p_approve THEN 'Your change request was approved ✅' ELSE 'Your change request was declined' END,
        CASE WHEN p_approve THEN 'You can edit your order now for 24 hours (' || v_order.id || ')'
             ELSE 'We could not approve the change. You can contact us to cancel the order if you prefer (' || v_order.id || ')' END,
        jsonb_build_object('orderId', v_order.id, 'changeRequest', p_request_id, 'approved', p_approve)
      );
      PERFORM public.push_kick();
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'push for the change decision skipped: %', SQLERRM;
  END;

  RETURN jsonb_build_object('status', CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END, 'expires_at', CASE WHEN p_approve THEN v_expiry ELSE NULL END);
END;
$$;

-- an open request ends with the order's «approval» stage: shipped, delivered, cancelled or returned
CREATE OR REPLACE FUNCTION public.close_order_change_requests()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF public.order_change_stage(NEW.status) IN ('locked', 'closed') THEN
    UPDATE public.order_change_requests
       SET status = 'cancelled', decided_at = now(), decision_note = coalesce(decision_note, 'تغيّرت حالة الطلب')
     WHERE order_id = NEW.id AND status IN ('pending', 'approved');
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_close_order_change_requests ON public.orders;
CREATE TRIGGER trg_close_order_change_requests
  AFTER UPDATE OF status ON public.orders
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public.close_order_change_requests();

-- who may call what: the internal helpers nobody, the customer's functions signed-in accounts, the staff's one signed-in accounts that are staff
REVOKE ALL ON FUNCTION public.order_change_stage(text)                           FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public._order_change_caps(public.orders)                  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._order_change_denial(jsonb, text)                  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._order_shipping_for(public.orders, text)           FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.close_order_change_requests()                      FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.customer_order_actions(text[])                     FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.customer_order_shipping_quote(text, text)          FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.customer_edit_order(text, jsonb)                   FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.request_order_change(text, text)                   FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.withdraw_order_change(uuid)                        FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.resolve_order_change(uuid, boolean, text)          FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.order_change_stage(text)                        TO authenticated;
GRANT EXECUTE ON FUNCTION public.customer_order_actions(text[])                  TO authenticated;
GRANT EXECUTE ON FUNCTION public.customer_order_shipping_quote(text, text)       TO authenticated;
GRANT EXECUTE ON FUNCTION public.customer_edit_order(text, jsonb)                TO authenticated;
GRANT EXECUTE ON FUNCTION public.request_order_change(text, text)                TO authenticated;
GRANT EXECUTE ON FUNCTION public.withdraw_order_change(uuid)                     TO authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_order_change(uuid, boolean, text)       TO authenticated;

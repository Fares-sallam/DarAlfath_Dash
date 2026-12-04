-- =====================================================================================================================
-- «سجل النشاط» must show EVERYTHING a person does in the dashboard, and must keep doing so for tables made later.
--
-- What was wrong (checked on the live database, 2026-12-05):
--   • only 21 of the 75 tables had the row trigger that writes the log (fn_audit_log_trigger). The other 54 included what the dashboard
--     edits every day: shipping prices, the home page (slides, layout, boxes, promo cards, best sellers), the menus, the catalogue tree and
--     the book placements, the store look, the links page, the app control and the notification settings, notifications written by hand,
--     authors and publishers, reviews' moderation, and ADMIN_SETTINGS (who may do what). A change there left no trace.
--   • every new table was born without the trigger, so the gap grew with every feature.
--   • a table with no `id` column (the placement tables) logged record_id = NULL.
--   • when writing a log row failed, the trigger only raised a WARNING nobody reads: a change could be saved and not logged, silently.
--
-- What this does (additive: tables, functions, triggers; no existing row is changed or deleted):
--   1. audit_exempt_tables: the few tables that are NOT logged on purpose, each with its reason (machine counters, the notification queue, a
--      customer's own cart, logs that are logs already …). Everything else is logged.
--   2. audit_attach_missing(): puts the trigger on every table that has none and is not exempt. It runs now (back-fill), by an EVENT TRIGGER
--      right after every CREATE TABLE (so a table made tomorrow is logged from its first row), and every 30 minutes as a second net.
--   3. fn_audit_log_trigger(): the same function as before, plus (a) record_id taken from the primary key when there is no `id`, (b) a
--      failed log write is recorded in audit_failures (the saved change still goes through, as before).
--   4. audit_health(): for the dashboard (admins): the tables with no log (must be empty), how many are logged / exempt, failures in 30 days.
--
-- Not back-filled: what was changed in those tables BEFORE this migration is not known, and the log does not guess.
-- =====================================================================================================================

-- ── 1) what is not logged, and why ─────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.audit_exempt_tables (
  table_name text        PRIMARY KEY,
  reason     text        NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.audit_exempt_tables ENABLE ROW LEVEL SECURITY;      -- no policy: read through audit_health() only
REVOKE ALL ON public.audit_exempt_tables FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.audit_failures (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  at         timestamptz NOT NULL DEFAULT now(),
  table_name text,
  action     text,
  record_id  text,
  error      text
);
ALTER TABLE public.audit_failures ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.audit_failures FROM PUBLIC, anon, authenticated;

INSERT INTO public.audit_exempt_tables (table_name, reason) VALUES
  ('audit_logs',              'the log itself'),
  ('audit_failures',          'the log''s own list of failed writes'),
  ('app_activity',            'one machine-written row per app open'),
  ('app_devices',             'one machine-written row per phone sign-in'),
  ('app_incidents',           'the app''s own error reports, machine-written'),
  ('auth_login_throttle',     'sign-in counters, machine-written'),
  ('rate_limit_counters',     'request counters, machine-written'),
  ('download_audit',          'a log of its own: every e-book download'),
  ('catalog_sync_errors',     'a log of its own'),
  ('control_publish_history', 'a history of its own'),
  ('push_outbox',             'the notification queue: one machine-written row per notification sent'),
  ('push_notifications_log',  'a log of its own'),
  ('push_offer_activations',  'a machine note made when an offer goes live'),
  ('push_offer_sent',         'a machine note per offer notification sent'),
  ('push_review_prompts',     'a machine note'),
  ('push_devices',            'phone notification tokens: customers'' own, rewritten on every app open'),
  ('notifications',           'each customer''s inbox, machine-written'),
  ('pending_payments',        'payment attempts: machine state (the orders and payments themselves are logged)'),
  ('pending_payment_stock',   'stock held for a payment attempt: machine state'),
  ('saved_carts',             'a customer''s cart autosave, rewritten every few seconds'),
  ('cart_reminder_optouts',   'a customer''s own opt-out'),
  ('wishlist',                'a customer''s own list'),
  ('iap_purchases',           'written by the verified-purchase function; the order it makes is logged'),
  ('order_item_components',   'the parts of a bundle line, written with the order (orders and order_items are logged)'),
  ('book_display_order',      'logged by set_book_display_order() itself: a trigger would log every change twice'),
  ('discount_offer_targets',  'every save of an offer replaces them (noise); the offer row itself is logged (20261228)')
ON CONFLICT (table_name) DO NOTHING;

-- ── 2) the key of the changed row ─────────────────────────────────────────────────────────────────────────────────────
-- `id` when the table has one (as before); otherwise the primary key's values joined with «|» (the placement tables have none).
CREATE OR REPLACE FUNCTION public.audit_record_key(p_relid oid, p_row jsonb) RETURNS text
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN p_row ? 'id' THEN p_row ->> 'id'
              ELSE (SELECT string_agg(COALESCE(p_row ->> a.attname, ''), '|' ORDER BY k.ord)
                      FROM pg_index i
                      CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord)
                      JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
                     WHERE i.indrelid = p_relid AND i.indisprimary)
         END
$$;

-- ── 3) the row trigger: unchanged, except the key and the record of a failed write ─────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_audit_log_trigger()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
  DECLARE
    v_user_id    uuid;
    v_user_email text;
    v_actor_name text;
    v_record_id  text;
    v_old_data   jsonb;
    v_new_data   jsonb;
    v_cust_id    uuid;
    v_addr       jsonb;
    v_guest      text;
  BEGIN
    BEGIN
      v_user_id := auth.uid();
      IF v_user_id IS NOT NULL THEN
        SELECT email INTO v_user_email FROM auth.users WHERE id = v_user_id LIMIT 1;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_user_id := NULL; v_user_email := NULL;
    END;

    IF TG_OP = 'DELETE' THEN
      v_old_data  := row_to_json(OLD)::JSONB;
      v_new_data  := NULL;
      v_record_id := public.audit_record_key(TG_RELID, v_old_data);
    ELSIF TG_OP = 'INSERT' THEN
      v_old_data  := NULL;
      v_new_data  := row_to_json(NEW)::JSONB;
      v_record_id := public.audit_record_key(TG_RELID, v_new_data);
    ELSE
      v_old_data  := row_to_json(OLD)::JSONB;
      v_new_data  := row_to_json(NEW)::JSONB;
      v_record_id := public.audit_record_key(TG_RELID, v_new_data);
    END IF;

    IF v_user_id IS NULL AND TG_OP = 'INSERT' AND TG_TABLE_NAME IN ('profiles', 'orders', 'order_items') THEN
      BEGIN
        IF TG_TABLE_NAME = 'profiles' THEN
          v_cust_id    := nullif(v_new_data->>'id', '')::uuid;
          v_user_email := nullif(btrim(v_new_data->>'email'), '');
          v_actor_name := nullif(btrim(v_new_data->>'full_name'), '');
        ELSE
          IF TG_TABLE_NAME = 'orders' THEN
            v_cust_id := nullif(v_new_data->>'user_id', '')::uuid;
            v_addr    := v_new_data->'shipping_address';
          ELSE
            SELECT o.user_id, to_jsonb(o.shipping_address) INTO v_cust_id, v_addr
            FROM public.orders o WHERE o.id::text = v_new_data->>'order_id';
          END IF;
          IF v_cust_id IS NOT NULL THEN
            SELECT email INTO v_user_email FROM auth.users WHERE id = v_cust_id;
          ELSE
            v_user_email := nullif(btrim(v_addr->>'email'), '');
            v_guest      := nullif(btrim(coalesce(v_addr->>'name', v_addr->>'full_name')), '');
            v_actor_name := coalesce(v_guest || ' (ضيف)', 'ضيف');
          END IF;
        END IF;
        IF v_cust_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_cust_id) THEN
          v_user_id := v_cust_id;
        END IF;
      EXCEPTION WHEN OTHERS THEN
        v_user_id := NULL; v_user_email := NULL; v_actor_name := NULL;
      END;
    END IF;

    BEGIN
      INSERT INTO audit_logs (user_id, user_email, actor_name, action, table_name, record_id, old_data, new_data)
      VALUES (v_user_id, v_user_email, v_actor_name, TG_OP, TG_TABLE_NAME, v_record_id, v_old_data, v_new_data);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'audit log skipped for %.%: %', TG_TABLE_SCHEMA, TG_TABLE_NAME, SQLERRM;
      -- the change itself must still be saved, but a missing log row is now written down (audit_health() counts these)
      BEGIN
        INSERT INTO public.audit_failures (table_name, action, record_id, error)
        VALUES (TG_TABLE_NAME, TG_OP, v_record_id, left(SQLERRM, 500));
      EXCEPTION WHEN OTHERS THEN
        NULL;
      END;
    END;

    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END;
  $function$;

-- ── 4) put the trigger on every table that has none ───────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.audit_attach_missing() RETURNS text[]
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  t record;
  attached text[] := '{}';
BEGIN
  FOR t IN
    SELECT c.oid, c.relname
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind = 'r'
       AND NOT EXISTS (SELECT 1 FROM public.audit_exempt_tables e WHERE e.table_name = c.relname)
       AND NOT EXISTS (SELECT 1 FROM pg_trigger g
                        WHERE g.tgrelid = c.oid AND NOT g.tgisinternal AND g.tgfoid = 'public.fn_audit_log_trigger'::regproc)
     ORDER BY c.relname
  LOOP
    BEGIN
      EXECUTE format(
        'CREATE OR REPLACE TRIGGER %I AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.fn_audit_log_trigger()',
        left('trg_audit_' || t.relname, 63), t.relname);
      attached := attached || t.relname;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'audit trigger not attached to %: %', t.relname, SQLERRM;
    END;
  END LOOP;
  RETURN attached;
END $$;
REVOKE ALL ON FUNCTION public.audit_attach_missing() FROM PUBLIC, anon, authenticated;

-- right after every CREATE TABLE: a table made tomorrow is logged from its first row. It never blocks the DDL.
CREATE OR REPLACE FUNCTION public.audit_on_create_table() RETURNS event_trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  BEGIN
    PERFORM public.audit_attach_missing();
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'audit auto-attach skipped: %', SQLERRM;    -- the 30-minute job below tries again
  END;
END $$;
REVOKE ALL ON FUNCTION public.audit_on_create_table() FROM PUBLIC, anon, authenticated;

DROP EVENT TRIGGER IF EXISTS audit_new_tables;
CREATE EVENT TRIGGER audit_new_tables ON ddl_command_end
  WHEN TAG IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
  EXECUTE FUNCTION public.audit_on_create_table();

-- the second net (also covers a table made by a tool that does not fire the event)
SELECT cron.schedule('audit-attach-missing', '*/30 * * * *', $cron$ SELECT public.audit_attach_missing(); $cron$);

-- back-fill: the tables that have no trigger today
SELECT public.audit_attach_missing();

-- ── 5) for the dashboard ─────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.audit_health() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'unlogged', (SELECT COALESCE(jsonb_agg(c.relname ORDER BY c.relname), '[]'::jsonb)
                   FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                  WHERE n.nspname = 'public' AND c.relkind = 'r'
                    AND NOT EXISTS (SELECT 1 FROM public.audit_exempt_tables e WHERE e.table_name = c.relname)
                    AND NOT EXISTS (SELECT 1 FROM pg_trigger g WHERE g.tgrelid = c.oid AND NOT g.tgisinternal AND g.tgfoid = 'public.fn_audit_log_trigger'::regproc)),
    'logged_tables', (SELECT count(DISTINCT g.tgrelid) FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
                       WHERE n.nspname = 'public' AND NOT g.tgisinternal AND g.tgfoid = 'public.fn_audit_log_trigger'::regproc),
    'exempt_tables', (SELECT count(*) FROM public.audit_exempt_tables),
    'failures_30d',  (SELECT count(*) FROM public.audit_failures WHERE at > now() - interval '30 days'),
    'last_failure',  (SELECT max(at) FROM public.audit_failures)
  );
END $$;
REVOKE ALL ON FUNCTION public.audit_health() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.audit_health() TO authenticated;
